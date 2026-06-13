// content/job-badge.js — classic content script (no ES imports allowed here).
// Scrapes the current page, asks the background SW to classify liveness, and
// renders a small badge. Re-runs on SPA navigation (LinkedIn, etc.).

(() => {
  const BADGE_ID = "aepply-liveness-badge";
  let lastUrl = "";

  // Collect the text of anything that looks like an interactive control, so the
  // classifier can spot a visible Apply button (= active posting).
  function collectApplyControls() {
    const nodes = document.querySelectorAll(
      'button, a, [role="button"], input[type="submit"], input[type="button"]'
    );
    const out = [];
    for (const n of nodes) {
      const t = (n.innerText || n.value || n.getAttribute("aria-label") || "").trim();
      if (t && t.length < 60) out.push(t);
      if (out.length > 200) break;
    }
    return out;
  }

  function buildPayload() {
    return {
      status: 0, // page already rendered in the browser; HTTP status unknown here
      finalUrl: location.href,
      bodyText: (document.body && document.body.innerText) || "",
      applyControls: collectApplyControls(),
    };
  }

  const STYLES = {
    active:   { bg: "#e6f4ea", fg: "#137333", label: "✓ Live posting" },
    expired:  { bg: "#fce8e6", fg: "#c5221f", label: "⚠ Likely closed" },
    uncertain:{ bg: "#f1f3f4", fg: "#5f6368", label: "? Unverified" },
  };

  function renderBadge(verdict) {
    const style = STYLES[verdict.result] || STYLES.uncertain;
    let el = document.getElementById(BADGE_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = BADGE_ID;
      el.style.cssText = [
        "position:fixed", "top:16px", "right:16px", "z-index:2147483647",
        "font:600 13px/1.4 system-ui,sans-serif", "padding:8px 12px",
        "border-radius:999px", "box-shadow:0 2px 8px rgba(0,0,0,.18)",
        "cursor:default", "user-select:none", "transition:opacity .2s",
      ].join(";");
      el.title = "Æpply — Apply & Evaluate";
      document.documentElement.appendChild(el);
    }
    el.style.background = style.bg;
    el.style.color = style.fg;
    el.textContent = `Æ  ${style.label}`;
    el.title = `Æpply: ${verdict.reason}`;
  }

  function evaluate() {
    if (!document.body) return;
    chrome.runtime.sendMessage({ type: "AEPPLY_LIVENESS", payload: buildPayload() }, (verdict) => {
      if (chrome.runtime.lastError || !verdict) return;
      renderBadge(verdict);
    });
  }

  // Initial run (slight delay so SPA content can hydrate).
  setTimeout(evaluate, 800);

  // Re-run when the SPA changes URL without a full reload.
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      const old = document.getElementById(BADGE_ID);
      if (old) old.remove();
      setTimeout(evaluate, 800);
    }
  }, 1000);
})();
