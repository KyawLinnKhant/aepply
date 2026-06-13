// terms.js — records acceptance of the Terms (version must match background.js).
const TERMS_VERSION = 1;
const status = document.getElementById("status");

chrome.storage.local.get("termsAccepted").then(({ termsAccepted }) => {
  if (termsAccepted === TERMS_VERSION) {
    status.textContent = "Already accepted ✓";
    status.className = "ok";
  }
});

document.getElementById("agree").addEventListener("click", async () => {
  await chrome.storage.local.set({ termsAccepted: TERMS_VERSION });
  status.textContent = "Accepted — you can close this tab and start using æpply.";
  status.className = "ok";
});
