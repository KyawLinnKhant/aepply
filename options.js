import { encryptSecret } from "./lib/crypto.js";
import * as pdfjsLib from "./vendor/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.mjs");

// Extract text from a PDF entirely in-browser (no upload, no server).
async function extractPdfText(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((it) => it.str).join(" ") + "\n";
  }
  return text;
}

// ---- skill-gap aggregator: tally missing skills across all scored jobs ----
function renderGaps() {
  const box = document.getElementById("gaps");
  chrome.storage.local.get("history").then(({ history }) => {
    const jobs = Object.values(history || {});
    if (!jobs.length) {
      box.innerHTML = `<span style="color:#5f6368">Score a few jobs and your most common skill gaps will show up here.</span>`;
      return;
    }
    const tally = {};
    for (const j of jobs) for (const s of j.missing || []) tally[s] = (tally[s] || 0) + 1;
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 15);
    const n = jobs.length;
    box.innerHTML =
      `<div style="color:#5f6368;font-size:13px;margin-bottom:8px">Based on ${n} scored job${n > 1 ? "s" : ""}.</div>` +
      top.map(([skill, count]) => {
        const pct = Math.round((100 * count) / n);
        return `<span style="display:inline-block;background:#fde8ef;color:#7a2447;border-radius:8px;padding:3px 9px;margin:3px 4px 3px 0;font-size:13px">${escapeHtml(skill)} <b>${pct}%</b></span>`;
      }).join("");
  });
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));
renderGaps();

function flash(el, msg, ok = true) {
  el.textContent = msg;
  el.style.color = ok ? "#137333" : "#c5221f";
  setTimeout(() => (el.textContent = ""), 2500);
}

// ---- résumé (stored LOCAL only — never synced, never sent out) ----
const resume = document.getElementById("resume");
const resumeStatus = document.getElementById("resumeStatus");

chrome.storage.local.get("masterCv").then(({ masterCv }) => {
  resume.value = masterCv || "";
});

document.getElementById("saveResume").addEventListener("click", async () => {
  // Résumé changed → invalidate cached reviews so they re-grade.
  await chrome.storage.local.set({ masterCv: resume.value, reviewCache: {} });
  flash(resumeStatus, "Saved ✓");
});

// PDF upload → extract text into the box (user reviews, then Saves).
const fileStatus = document.getElementById("fileStatus");
document.getElementById("resumeFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  fileStatus.textContent = "Reading PDF…";
  try {
    const text = (await extractPdfText(file)).trim();
    if (text.length < 30) {
      fileStatus.textContent = "Couldn't extract text — is it a scanned image? Please paste your résumé instead.";
      return;
    }
    resume.value = text;
    fileStatus.textContent = `Loaded “${file.name}”. Review the text below, then Save résumé.`;
  } catch (err) {
    fileStatus.textContent = "Couldn't read this PDF. Please paste your résumé instead.";
  }
});

// ---- BYOK AI settings (stored LOCAL only — key never synced/sent to us) ----
const baseUrl = document.getElementById("baseUrl");
const model = document.getElementById("model");
const apiKey = document.getElementById("apiKey");
const provider = document.getElementById("provider");
const providerHint = document.getElementById("providerHint");
const byokStatus = document.getElementById("byokStatus");

const PRESETS = {
  openrouter: { url: "https://openrouter.ai/api/v1", model: "openrouter/auto",
    hint: "Get a key at openrouter.ai/keys. Auto-picks a good model — or set your own in Advanced." },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.0-flash",
    hint: "Get a key at aistudio.google.com/api-keys. Free tier may train on your data." },
  openai: { url: "https://api.openai.com/v1", model: "gpt-4o-mini",
    hint: "Get a key at platform.openai.com/api-keys." },
  groq: { url: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile",
    hint: "Get a key at console.groq.com/keys. Fast and free." },
  local: { url: "http://localhost:11434/v1", model: "llama3.1",
    hint: "Run Ollama locally. Key can be anything (e.g. 'ollama'). Fully private." },
  custom: { url: "", model: "", hint: "Enter your own OpenAI-compatible base URL and model below." },
};

function applyPreset(name) {
  const p = PRESETS[name] || PRESETS.custom;
  providerHint.textContent = p.hint;
  if (name !== "custom") { baseUrl.value = p.url; model.value = p.model; }
}

// Reverse-lookup which provider a stored base URL belongs to.
function detectProvider(url) {
  for (const [name, p] of Object.entries(PRESETS)) {
    if (p.url && url && url.trim().replace(/\/+$/, "") === p.url) return name;
  }
  return url ? "custom" : "openrouter";
}

provider.addEventListener("change", () => applyPreset(provider.value));

let currentByok = {};
chrome.storage.local.get("byok").then(({ byok }) => {
  currentByok = byok || {};
  baseUrl.value = currentByok.baseUrl || "";
  model.value = currentByok.model || "";
  apiKey.value = currentByok.apiKey || ""; // empty when encrypted
  if (currentByok.apiKey || currentByok.enc) apiKey.placeholder = "key saved — leave blank to keep it";
  const detected = detectProvider(currentByok.baseUrl);
  provider.value = detected;
  if (!currentByok.baseUrl) applyPreset(detected); // first-time: prefill defaults
  else providerHint.textContent = (PRESETS[detected] || PRESETS.custom).hint;
});

const passphrase = document.getElementById("passphrase");

document.getElementById("saveByok").addEventListener("click", async () => {
  const url = baseUrl.value.trim();
  let mdl = model.value.trim();
  if (!mdl && /openrouter\.ai/i.test(url)) mdl = "openrouter/auto";
  const key = apiKey.value.trim();
  const pass = passphrase.value;

  const byok = { baseUrl: url, model: mdl };
  if (key && pass) {
    byok.enc = await encryptSecret(key, pass); // encrypted; plaintext NOT stored
  } else if (key) {
    byok.apiKey = key; // no passphrase → stored unencrypted
  } else if (currentByok.enc) {
    byok.enc = currentByok.enc; // field left blank → keep existing encrypted key
  } else if (currentByok.apiKey) {
    byok.apiKey = currentByok.apiKey; // keep existing plaintext key
  }

  await chrome.storage.local.set({ byok });
  currentByok = byok;
  await chrome.storage.session.remove("aiKey"); // clear any old unlocked copy
  passphrase.value = "";

  // Request access only to the chosen provider's origin (not all sites).
  let granted = true;
  try {
    const origin = new URL(url).origin + "/*";
    granted = await chrome.permissions.request({ origins: [origin] });
  } catch (e) { /* ignore unparsable URL */ }

  if (!granted) flash(byokStatus, "Saved — but AI access wasn't allowed; reviews fail until you allow it.", false);
  else flash(byokStatus, key && pass ? "Saved & encrypted 🔐" : "Saved ✓");
});

// ---- companies (synced, not sensitive) ----
const json = document.getElementById("json");
const companiesStatus = document.getElementById("companiesStatus");

chrome.storage.sync.get("userCompanies").then(({ userCompanies }) => {
  json.value = JSON.stringify(userCompanies || {}, null, 2);
});

document.getElementById("saveCompanies").addEventListener("click", async () => {
  let parsed;
  try {
    parsed = JSON.parse(json.value || "{}");
  } catch (e) {
    flash(companiesStatus, "Invalid JSON: " + e.message, false);
    return;
  }
  const normalized = {};
  for (const [k, v] of Object.entries(parsed)) {
    normalized[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = v;
  }
  await chrome.storage.sync.set({ userCompanies: normalized });
  flash(companiesStatus, "Saved ✓");
});

// ---- data & privacy ----
document.getElementById("clearData").addEventListener("click", async () => {
  if (!confirm("Delete your résumé, AI key, history, and all settings from this device? This cannot be undone.")) return;
  await chrome.storage.local.clear();
  await chrome.storage.sync.clear();
  try { await chrome.storage.session.clear(); } catch (e) { /* session may be empty */ }
  resume.value = ""; apiKey.value = ""; baseUrl.value = ""; model.value = ""; passphrase.value = ""; json.value = "{}";
  currentByok = {};
  renderGaps();
  flash(document.getElementById("clearStatus"), "All data cleared ✓");
});

document.getElementById("openTerms").addEventListener("click", (e) => {
  e.preventDefault();
  window.open(chrome.runtime.getURL("terms.html"));
});
