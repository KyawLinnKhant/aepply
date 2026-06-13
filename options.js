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
const byokStatus = document.getElementById("byokStatus");

chrome.storage.local.get("byok").then(({ byok }) => {
  if (byok) {
    baseUrl.value = byok.baseUrl || "";
    model.value = byok.model || "";
    apiKey.value = byok.apiKey || "";
  }
});

document.getElementById("saveByok").addEventListener("click", async () => {
  await chrome.storage.local.set({
    byok: {
      baseUrl: baseUrl.value.trim(),
      model: model.value.trim(),
      apiKey: apiKey.value.trim(),
    },
  });
  flash(byokStatus, "Saved ✓");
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
