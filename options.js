import { encryptSecret } from "./lib/crypto.js";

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
  await chrome.storage.local.set({ masterCv: resume.value });
  flash(resumeStatus, "Saved ✓");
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
  flash(byokStatus, key && pass ? "Saved & encrypted 🔐" : "Saved ✓");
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
