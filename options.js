const ta = document.getElementById("json");
const status = document.getElementById("status");

function setStatus(msg, ok = true) {
  status.textContent = msg;
  status.style.color = ok ? "#137333" : "#c5221f";
  setTimeout(() => (status.textContent = ""), 2500);
}

chrome.storage.sync.get("userCompanies").then(({ userCompanies }) => {
  ta.value = JSON.stringify(userCompanies || {}, null, 2);
});

document.getElementById("save").addEventListener("click", async () => {
  let parsed;
  try {
    parsed = JSON.parse(ta.value || "{}");
  } catch (e) {
    setStatus("Invalid JSON: " + e.message, false);
    return;
  }
  // normalize keys (lowercase, strip non-alphanumerics)
  const normalized = {};
  for (const [k, v] of Object.entries(parsed)) {
    normalized[k.toLowerCase().replace(/[^a-z0-9]/g, "")] = v;
  }
  await chrome.storage.sync.set({ userCompanies: normalized });
  setStatus("Saved ✓");
});
