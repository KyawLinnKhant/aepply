// background.js — MV3 service worker. Wires the context menu to the resolver,
// and answers liveness checks from the content script.
import { parseSelection, buildUrl } from "./resolver.js";
import { classifyLiveness } from "./lib/liveness.js";
import { scoreResume, fitVerdict } from "./lib/grader.js";
import { stripPII } from "./lib/pii.js";
import { deepReview } from "./lib/llm.js";
import { decryptSecret } from "./lib/crypto.js";

// Resolve the usable API key: plaintext if unencrypted, else the in-memory
// (storage.session, never written to disk) decrypted copy. null = locked.
async function resolveApiKey(byok) {
  if (!byok) return null;
  if (byok.apiKey) return byok.apiKey;          // unencrypted
  if (byok.enc) {
    const { aiKey } = await chrome.storage.session.get("aiKey");
    return aiKey || null;                        // null → needs unlock
  }
  return null;
}

const MENU_ID = "career-jump-find";

// Curated map: bundled default, overridable from the options page (chrome.storage).
let curatedMap = {};

async function loadCuratedMap() {
  // 1) bundled defaults
  try {
    const res = await fetch(chrome.runtime.getURL("companies.json"));
    const json = await res.json();
    delete json._comment;
    curatedMap = json;
  } catch (e) {
    curatedMap = {};
  }
  // 2) user overrides/additions from options page
  const { userCompanies } = await chrome.storage.sync.get("userCompanies");
  if (userCompanies && typeof userCompanies === "object") {
    curatedMap = { ...curatedMap, ...userCompanies };
  }
}

function createMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Find this job: "%s"',
      contexts: ["selection"]
    });
  });
}

// Create the menu FIRST, independent of the (async) config load, so a slow or
// failed fetch can never stop the menu from appearing.
chrome.runtime.onInstalled.addListener((details) => {
  createMenu();
  loadCuratedMap();
  // Show the Terms on first install.
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("terms.html") });
  }
});

chrome.runtime.onStartup.addListener(() => {
  createMenu();
  loadCuratedMap();
});

// Keep the map fresh if the user edits it in options.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.userCompanies) loadCuratedMap();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) return;
  if (Object.keys(curatedMap).length === 0) await loadCuratedMap();

  const parsed = parseSelection(info.selectionText);
  const url = buildUrl(parsed, curatedMap, info.selectionText);

  chrome.tabs.create({ url, index: tab ? tab.index + 1 : undefined });
});

// Record a scored job into local history, keyed so re-scoring updates in place.
// Powers the skill-gap aggregator. Capped to the most recent 200 jobs.
async function recordHistory(key, entry) {
  if (!key) return;
  const { history } = await chrome.storage.local.get("history");
  const h = history || {};
  h[key] = { ...entry, ts: Date.now() };
  const keys = Object.keys(h);
  if (keys.length > 200) {
    keys.sort((a, b) => h[a].ts - h[b].ts);
    for (const k of keys.slice(0, keys.length - 200)) delete h[k];
  }
  await chrome.storage.local.set({ history: h });
}

// Content script asks "is this posting live?" — we run the ported career-ops
// classifier and reply. Pure logic, instant, no network, no LLM.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === "AEPPLY_LIVENESS") {
    sendResponse(classifyLiveness(msg.payload || {}));
    return; // synchronous
  }

  if (msg.type === "AEPPLY_SCORE") {
    // Read the user's résumé from LOCAL storage (never synced, never sent out)
    // and score it against the JD entirely on-device.
    chrome.storage.local.get("masterCv").then(({ masterCv }) => {
      if (!masterCv || !masterCv.trim()) {
        sendResponse({ error: "no-resume" });
      } else {
        const result = scoreResume(msg.jdText || "", masterCv);
        sendResponse({ ...result, verdict: fitVerdict(result.score) });
        if (result.score != null) {
          recordHistory(msg.jobKey, { score: result.score, missing: result.missing, title: msg.title, company: msg.company });
        }
      }
    });
    return true; // async response
  }

  if (msg.type === "AEPPLY_OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "AEPPLY_OPEN_TERMS") {
    chrome.tabs.create({ url: chrome.runtime.getURL("terms.html") });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "AEPPLY_HAS_AI") {
    // Tell the content script ONLY whether AI is configured — never the key.
    chrome.storage.local.get("byok").then(({ byok }) => {
      sendResponse({ hasAI: !!(byok && byok.baseUrl && (byok.apiKey || byok.enc)) });
    });
    return true; // async
  }

  if (msg.type === "AEPPLY_UNLOCK") {
    // Decrypt the key with the user's passphrase and cache it in memory-only
    // session storage (never written to disk). Passphrase is not stored.
    chrome.storage.local.get("byok").then(async ({ byok }) => {
      if (!byok || !byok.enc) return sendResponse({ ok: true }); // nothing to unlock
      try {
        const key = await decryptSecret(byok.enc, msg.passphrase || "");
        await chrome.storage.session.set({ aiKey: key });
        sendResponse({ ok: true });
      } catch (e) {
        sendResponse({ error: "bad-passphrase" });
      }
    });
    return true; // async
  }

  if (msg.type === "AEPPLY_LOCK") {
    chrome.storage.session.remove("aiKey").then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "AEPPLY_FIND_JOB") {
    // Easy Apply has no company link — resolve one from title + company via the
    // curated map (direct jump) or smart search fallback.
    (async () => {
      if (Object.keys(curatedMap).length === 0) await loadCuratedMap();
      const title = msg.title || "", company = msg.company || "";
      const url = buildUrl({ title, company }, curatedMap, `${title} at ${company}`);
      sendResponse({ url });
    })();
    return true; // async
  }

  if (msg.type === "AEPPLY_DEEP_REVIEW") {
    // Optional BYOK AI review. Résumé + key live in LOCAL storage. We strip PII
    // from the résumé before it ever leaves the machine.
    chrome.storage.local.get(["masterCv", "byok"]).then(async ({ masterCv, byok }) => {
      if (!masterCv || !masterCv.trim()) return sendResponse({ error: "no-resume" });
      if (!byok || !byok.baseUrl) return sendResponse({ error: "no-byok" });
      const apiKey = await resolveApiKey(byok);
      if (byok.enc && !apiKey) return sendResponse({ error: "locked" }); // needs passphrase
      if (!apiKey) return sendResponse({ error: "no-byok" });
      const safeCv = stripPII(masterCv);
      // Deterministic anchor: same résumé + JD → same %, every run.
      const local = scoreResume(msg.jdText || "", masterCv);
      const anchor = local.score == null ? undefined : local.score;
      const out = await deepReview({ baseUrl: byok.baseUrl, model: byok.model, apiKey }, msg.jdText || "", safeCv, anchor);
      if (out && !out.error && anchor != null) out.score = anchor;
      if (anchor != null) recordHistory(msg.jobKey, { score: anchor, missing: local.missing, title: msg.title, company: msg.company });
      sendResponse(out);
    });
    return true; // async
  }
});
