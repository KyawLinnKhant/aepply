// background.js — MV3 service worker. Wires the context menu to the resolver,
// and answers liveness checks from the content script.
import { parseSelection, buildUrl } from "./resolver.js";
import { classifyLiveness } from "./lib/liveness.js";
import { scoreResume, fitVerdict } from "./lib/grader.js";
import { stripPII } from "./lib/pii.js";
import { deepReview } from "./lib/llm.js";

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
chrome.runtime.onInstalled.addListener(() => {
  createMenu();
  loadCuratedMap();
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
      }
    });
    return true; // async response
  }

  if (msg.type === "AEPPLY_OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "AEPPLY_HAS_AI") {
    // Tell the content script ONLY whether AI is configured — never the key.
    chrome.storage.local.get("byok").then(({ byok }) => {
      sendResponse({ hasAI: !!(byok && byok.apiKey && byok.baseUrl) });
    });
    return true; // async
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
      if (!byok || !byok.baseUrl || !byok.apiKey || !byok.model) return sendResponse({ error: "no-byok" });
      const safeCv = stripPII(masterCv);
      const out = await deepReview(byok, msg.jdText || "", safeCv);
      sendResponse(out);
    });
    return true; // async
  }
});
