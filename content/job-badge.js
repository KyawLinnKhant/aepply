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

  // Compact "æ" icon button. Clicking it runs the review.
  function scoreButton() {
    const btn = document.createElement("button");
    btn.id = "aepply-score-btn";
    btn.textContent = "æ";
    btn.title = "Review my résumé against this job";
    btn.style.cssText = [
      "background:#2563eb", "color:#fff", "border:0", "width:38px", "height:38px",
      "border-radius:50%", "box-shadow:0 2px 8px rgba(0,0,0,.22)", "cursor:pointer",
      "font:700 20px/1 system-ui,sans-serif", "display:flex", "align-items:center",
      "justify-content:center", "padding:0",
    ].join(";");
    btn.addEventListener("click", onScoreClick);
    return btn;
  }

  function card() {
    const c = document.createElement("div");
    c.id = "aepply-score-card";
    c.style.cssText = [
      "background:#fff", "color:#1a1a1a", "border:1px solid #e0e0e0",
      "padding:14px 16px", "border-radius:14px", "box-shadow:0 6px 20px rgba(0,0,0,.20)",
      "width:300px", "max-height:70vh", "overflow:auto",
      "font:500 13px/1.55 system-ui,sans-serif", "text-align:left", "position:relative",
    ].join(";");
    return c;
  }

  function onScoreClick(e) {
    const btn = e.currentTarget;
    btn.textContent = "…";
    btn.disabled = true;
    btn.style.opacity = "0.7";
    const started = Date.now();

    safeSend({ type: "AEPPLY_SCORE", jdText: getJdText() }, (res) => {
      const wait = Math.max(0, 900 - (Date.now() - started));
      setTimeout(() => {
        btn.textContent = "æ";
        btn.disabled = false;
        btn.style.opacity = "1";
        renderScore(res);
      }, wait);
    });
  }

  // A labelled list of skill chips.
  function skillBlock(title, items, color) {
    if (!items || !items.length) return "";
    const chips = items.map((s) =>
      `<span style="display:inline-block;background:${color}1a;color:${color};` +
      `border-radius:6px;padding:1px 7px;margin:2px 3px 2px 0;font-size:12px">${escapeHtml(s)}</span>`
    ).join("");
    return `<div style="margin-top:10px"><div style="font-weight:700;color:${color}">${title}</div>` +
           `<div style="margin-top:4px">${chips}</div></div>`;
  }

  function renderScore(res) {
    const panel = ensurePanel();
    const old = document.getElementById("aepply-score-card");
    if (old) old.remove();

    const c = card();

    if (!res || res.error === "no-resume") {
      c.innerHTML =
        `<b>Add your résumé first</b><br><span style="color:#5f6368">` +
        `Paste it in settings — stored only on your device.</span><br>` +
        `<a id="aepply-open-opts" href="#" style="color:#2563eb;font-weight:600">Open settings →</a>`;
    } else if (!res.verdict || res.score === null) {
      const rec = res.verdict ? res.verdict.recommendation : "Open the full job description, then score again.";
      c.innerHTML = `<b>Couldn't read the job</b><br><span style="color:#5f6368">${escapeHtml(rec)}</span>`;
    } else {
      const color = res.score >= 70 ? "#137333" : res.score >= 45 ? "#b06000" : "#c5221f";
      const matched = res.matched || [], missing = res.missing || [];
      c.innerHTML =
        `<button id="aepply-card-x" title="close" style="position:absolute;top:8px;right:10px;` +
        `border:0;background:none;font-size:16px;color:#9aa0a6;cursor:pointer">×</button>` +
        `<div style="font:800 26px/1 system-ui;color:${color}">${res.score}%</div>` +
        `<div style="font-weight:700;margin-top:2px">${escapeHtml(res.verdict.label)} ` +
        `<span style="color:#5f6368;font-weight:500">· ${matched.length}/${res.jdCount} skills</span></div>` +
        skillBlock(`✓ You have (${matched.length})`, matched.slice(0, 18), "#137333") +
        (missing.length
          ? skillBlock(`✗ Gaps to address (${missing.length})`, missing.slice(0, 18), "#c5221f")
          : `<div style="margin-top:10px;color:#137333;font-weight:600">🎯 You cover every skill in this job.</div>`) +
        `<div style="margin-top:12px;padding-top:10px;border-top:1px solid #eee;color:#3c4043">` +
        `<b>💡 Recommendation</b><br>${escapeHtml(res.verdict.recommendation)}</div>`;
    }

    panel.appendChild(c);

    const x = document.getElementById("aepply-card-x");
    if (x) x.addEventListener("click", () => c.remove());
    const link = document.getElementById("aepply-open-opts");
    if (link) link.addEventListener("click", (ev) => {
      ev.preventDefault();
      safeSend({ type: "AEPPLY_OPEN_OPTIONS" });
    });
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (m) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));

  // ---- page rim (liveness, LinkedIn only) ---------------------------------
  // Full-viewport colored frame: green = active, yellow = unverified/uncertain,
  // red = closed. pointer-events:none so it never blocks the page.
  const RIM_ID = "aepply-rim";
  const RIM_COLOR = { active: "#1e8e3e", uncertain: "#f9ab00", expired: "#d93025" };
  function setRim(result) {
    let rim = document.getElementById(RIM_ID);
    if (!rim) {
      rim = document.createElement("div");
      rim.id = RIM_ID;
      rim.style.cssText = [
        "position:fixed", "inset:0", "pointer-events:none", "z-index:2147483646",
        "border:5px solid", "box-sizing:border-box", "transition:border-color .2s",
      ].join(";");
      document.documentElement.appendChild(rim);
    }
    rim.style.borderColor = RIM_COLOR[result] || RIM_COLOR.uncertain;
  }
  function clearRim() {
    const r = document.getElementById(RIM_ID);
    if (r) r.remove();
  }

  // ---- orchestration -------------------------------------------------------
  // æ button: ALWAYS shown (we only run on job portals). Liveness pill + rim:
  // LinkedIn only (Easy Apply = validate; embedded = unverified).
  function render({ linkedin, applyType, verdict }) {
    const panel = ensurePanel();
    const keepCard = document.getElementById("aepply-score-card");
    panel.innerHTML = "";

    if (linkedin && applyType === "easy" && verdict) {
      panel.appendChild(pillEl(verdict.result, verdict.reason));
      setRim(verdict.result);
    } else if (linkedin && applyType === "embedded") {
      panel.appendChild(pillEl("uncertain", "Apply on company site — not validated"));
      setRim("uncertain");
    } else {
      clearRim(); // non-LinkedIn, or LinkedIn still loading → no rim
    }

    panel.appendChild(scoreButton()); // always findable
    if (keepCard) panel.appendChild(keepCard); // don't lose an open review
  }

  // Returns true once "settled" (nothing more to wait for), so polling can stop.
  function evaluate() {
    if (!document.body) return false;
    const linkedin = isLinkedIn();
    const controls = collectApplyControls();
    const applyType = detectApplyType(controls);

    if (linkedin && applyType === "easy") {
      const payload = { status: 0, finalUrl: location.href, bodyText: document.body.innerText || "", applyControls: controls };
      render({ linkedin, applyType: "easy", verdict: null }); // button now, pill on reply
      safeSend({ type: "AEPPLY_LIVENESS", payload }, (verdict) => {
        render({ linkedin, applyType: "easy", verdict });
      });
      return true;
    }
    if (linkedin && applyType === "embedded") {
      render({ linkedin, applyType: "embedded", verdict: null });
      return true;
    }

    // Non-LinkedIn portal, or LinkedIn still hydrating: show the button now.
    // On LinkedIn keep polling so the pill/rim can appear once Apply loads.
    render({ linkedin, applyType: "none", verdict: null });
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
      clearRim();
      startPolling();
    }
  }, 1000);
})();
