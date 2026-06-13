// content/job-badge.js — LinkedIn job pages only (classic content script).
// Rules:
//   • Easy Apply job  → validate liveness (✓ live / ⚠ closed).
//   • Embedded "Apply on company website" → always "unverified" (you'd just
//     click the link; we don't validate those).
//   • A clickable "Score fit" button grades your résumé vs the JD on-device.

(() => {
  const PANEL_ID = "aepply-panel";
  let lastUrl = "";

  // After a dev-mode extension reload, this content script is orphaned: its
  // chrome.runtime context is invalid and any call throws / returns
  // chrome-extension://invalid/. Guard every message so it fails silently and
  // stops polling instead of spamming the console. (Refresh the tab to recover.)
  function contextAlive() {
    try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; }
  }
  function safeSend(msg, cb) {
    if (!contextAlive()) { stopPolling(); return; }
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return;
        if (cb) cb(res);
      });
    } catch (e) {
      stopPolling(); // context invalidated mid-flight
    }
  }

  // ---- page scraping -------------------------------------------------------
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

  // "easy" | "embedded" | "none"
  function detectApplyType(controls) {
    if (controls.some((c) => /easy apply/i.test(c))) return "easy";
    if (controls.some((c) => /\bapply\b/i.test(c) && !/easy apply/i.test(c))) return "embedded";
    return "none";
  }

  function getJdText() {
    const sels = [
      // LinkedIn
      ".jobs-description__content", "#job-details", ".jobs-box__html-content",
      ".jobs-description-content__text",
      // Indeed
      "#jobDescriptionText",
      // Workday
      "[data-automation-id='jobPostingDescription']",
      // Greenhouse
      "#content", ".job__description",
      // Ashby / Lever / Glassdoor (class fragments)
      "[class*='_descriptionText']", ".posting-page", "[class*='JobDetails_jobDescription']",
      // generic
      "article",
    ];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && el.innerText && el.innerText.length > 200) return el.innerText;
    }
    return (document.body && document.body.innerText) || "";
  }

  const isLinkedIn = () => /(^|\.)linkedin\.com$/i.test(location.hostname);

  // ---- UI ------------------------------------------------------------------
  const PILL = {
    active:    { bg: "#e6f4ea", fg: "#137333", label: "✓ Live posting" },
    expired:   { bg: "#fce8e6", fg: "#c5221f", label: "⚠ Likely closed" },
    uncertain: { bg: "#f1f3f4", fg: "#5f6368", label: "? Unverified" },
  };

  function ensurePanel() {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.style.cssText = [
      "position:fixed", "top:16px", "right:16px", "z-index:2147483647",
      "display:flex", "flex-direction:column", "gap:6px", "align-items:flex-end",
      "font:600 13px/1.4 system-ui,sans-serif",
    ].join(";");
    document.documentElement.appendChild(panel);
    return panel;
  }

  function pillEl(result, reason) {
    const s = PILL[result] || PILL.uncertain;
    const el = document.createElement("div");
    el.style.cssText = [
      `background:${s.bg}`, `color:${s.fg}`, "padding:8px 12px", "border-radius:999px",
      "box-shadow:0 2px 8px rgba(0,0,0,.18)", "user-select:none", "white-space:nowrap",
    ].join(";");
    el.textContent = `æ  ${s.label}`;
    el.title = `æpply: ${reason || ""}`;
    return el;
  }

  function scoreButton() {
    const btn = document.createElement("button");
    btn.textContent = "æ  Score fit";
    btn.style.cssText = [
      "background:#2563eb", "color:#fff", "border:0", "padding:8px 12px",
      "border-radius:999px", "box-shadow:0 2px 8px rgba(0,0,0,.18)", "cursor:pointer",
      "font:600 13px/1.4 system-ui,sans-serif",
    ].join(";");
    btn.addEventListener("click", onScoreClick);
    return btn;
  }

  function card(html) {
    const c = document.createElement("div");
    c.style.cssText = [
      "background:#fff", "color:#1a1a1a", "border:1px solid #e0e0e0",
      "padding:10px 12px", "border-radius:12px", "box-shadow:0 4px 14px rgba(0,0,0,.18)",
      "max-width:260px", "font:500 12px/1.5 system-ui,sans-serif", "text-align:left",
    ].join(";");
    c.innerHTML = html;
    return c;
  }

  function onScoreClick(e) {
    const btn = e.currentTarget;
    btn.textContent = "æ  Scoring…";
    btn.disabled = true;
    btn.style.opacity = "0.7";
    const started = Date.now();

    safeSend({ type: "AEPPLY_SCORE", jdText: getJdText() }, (res) => {
      // keep "Scoring…" visible briefly so it reads as work happening
      const wait = Math.max(0, 900 - (Date.now() - started));
      setTimeout(() => {
        btn.textContent = "æ  Score fit";
        btn.disabled = false;
        btn.style.opacity = "1";
        renderScore(res);
      }, wait);
    });
  }

  function renderScore(res) {
    const panel = ensurePanel();
    const old = document.getElementById("aepply-score-card");
    if (old) old.remove();

    let c;
    if (!res || res.error === "no-resume") {
      c = card(
        `<b>Add your résumé first.</b><br>Open settings to paste it (stored only on your device).<br>` +
        `<a id="aepply-open-opts" href="#" style="color:#2563eb">Open settings →</a>`
      );
    } else if (res.score === null) {
      c = card(`Couldn't read enough of the job description to score.`);
    } else {
      const color = res.score >= 70 ? "#137333" : res.score >= 45 ? "#b06000" : "#c5221f";
      const missing = (res.missing || []).slice(0, 6);
      c = card(
        `<div style="font:700 18px/1.2 system-ui"><span style="color:${color}">${res.score}%</span> fit ` +
        `<span style="color:#5f6368;font:500 11px/1 system-ui">(${res.matched.length}/${res.jdCount} skills)</span></div>` +
        (missing.length
          ? `<div style="margin-top:6px;color:#5f6368">Missing: ${missing.map(escapeHtml).join(", ")}</div>`
          : `<div style="margin-top:6px;color:#137333">You hit every skill in the JD 🎯</div>`)
      );
    }
    c.id = "aepply-score-card";
    panel.appendChild(c);

    const link = document.getElementById("aepply-open-opts");
    if (link) link.addEventListener("click", (ev) => {
      ev.preventDefault();
      safeSend({ type: "AEPPLY_OPEN_OPTIONS" });
    });
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (m) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));

  // ---- orchestration -------------------------------------------------------
  // Liveness pill: LinkedIn only (Easy Apply = validate; embedded = unverified).
  // Score button: every portal where we detect a job posting.
  function render({ linkedin, applyType, verdict, isJobPage }) {
    const panel = ensurePanel();
    panel.innerHTML = "";
    let shown = false;

    if (linkedin && applyType === "easy" && verdict) {
      panel.appendChild(pillEl(verdict.result, verdict.reason));
      shown = true;
    } else if (linkedin && applyType === "embedded") {
      panel.appendChild(pillEl("uncertain", "Apply on company site — not validated"));
      shown = true;
    }

    if (isJobPage) {
      panel.appendChild(scoreButton());
      shown = true;
    }
    if (!shown) panel.remove();
  }

  function looksLikeJobPage(linkedin, applyType, jdLen) {
    if (applyType !== "none") return true;
    if (jdLen > 600) return true;
    if (linkedin) {
      return /\/jobs\/(view|search|collections)/.test(location.pathname) ||
             /currentjobid=/i.test(location.search);
    }
    return false;
  }

  // Returns true once "settled" (nothing more to wait for), so polling can stop.
  function evaluate() {
    if (!document.body) return false;
    const linkedin = isLinkedIn();
    const controls = collectApplyControls();
    const applyType = detectApplyType(controls);
    const isJobPage = looksLikeJobPage(linkedin, applyType, getJdText().length);

    if (!isJobPage) {
      const p = document.getElementById(PANEL_ID);
      if (p) p.remove();
      return false; // keep polling a bit in case content is still loading
    }

    if (linkedin && applyType === "easy") {
      const payload = { status: 0, finalUrl: location.href, bodyText: document.body.innerText || "", applyControls: controls };
      safeSend({ type: "AEPPLY_LIVENESS", payload }, (verdict) => {
        render({ linkedin, applyType, verdict, isJobPage: true });
      });
      return true; // got the pill — settled
    }
    if (linkedin && applyType === "embedded") {
      render({ linkedin, applyType, verdict: null, isJobPage: true });
      return true;
    }

    // Job page, but apply type not resolved yet (LinkedIn still loading) or a
    // non-LinkedIn portal. Show the Score button now; on LinkedIn keep polling
    // so the live/unverified pill can still appear once the button loads.
    render({ linkedin, applyType: "none", verdict: null, isJobPage: true });
    return !linkedin;
  }

  // Poll because LinkedIn (and other SPAs) hydrate content asynchronously —
  // a single shot at load time misses the Apply button and JD.
  let pollTimer = null;
  function startPolling() {
    stopPolling();
    let n = 0;
    const tryOnce = () => { if (evaluate() || ++n >= 10) stopPolling(); };
    setTimeout(tryOnce, 500);
    pollTimer = setInterval(tryOnce, 800);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  startPolling();

  // Re-run on SPA navigation (URL changes without a full reload).
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      const p = document.getElementById(PANEL_ID);
      if (p) p.remove();
      startPolling();
    }
  }, 1000);
})();
