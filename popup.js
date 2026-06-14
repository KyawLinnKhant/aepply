const $ = (id) => document.getElementById(id);

chrome.storage.local.get(["masterCv", "byok", "aiCalls", "totalTokens", "enabled"]).then(({ masterCv, byok, aiCalls, totalTokens, enabled }) => {
  const hasResume = !!(masterCv && masterCv.trim());
  const hasKey = !!(byok && byok.baseUrl && (byok.apiKey || byok.enc));
  $("resumeState").textContent = hasResume ? "✓ set" : "✗ missing";
  $("resumeState").className = hasResume ? "ok" : "no";
  $("keyState").textContent = hasKey ? "✓ set" : "✗ missing";
  $("keyState").className = hasKey ? "ok" : "no";
  $("calls").textContent = aiCalls || 0;
  $("tokens").textContent = (totalTokens || 0).toLocaleString();
  $("enabled").checked = enabled !== false; // default on
});

$("enabled").addEventListener("change", (e) => {
  chrome.storage.local.set({ enabled: e.target.checked });
});

$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("terms").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL("terms.html") });
});
