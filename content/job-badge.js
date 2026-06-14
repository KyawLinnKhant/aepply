// content/job-badge.js — LinkedIn job pages only (classic content script).
// Rules:
//   • Easy Apply job  → validate liveness (✓ live / ⚠ closed).
//   • Embedded "Apply on company website" → always "unverified" (you'd just
//     click the link; we don't validate those).
//   • A clickable "Score fit" button grades your résumé vs the JD on-device.

(() => {
  const PANEL_ID = "aepply-panel";
  const TERMS_VERSION = 1; // must match terms.js / background.js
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

  function getJd() {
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
      // generic role/markup hints (resilient to class renames)
      "[class*='job-description']", "[class*='jobDescription']", "[id*='job-description']",
      "[class*='description__text']", "[class*='vacancy']", "[class*='posting']",
      "article", "main", "[role='main']",
    ];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && el.innerText && el.innerText.trim().length > 200) return { text: el.innerText, found: true };
    }
    // Fell back to the whole page — not a real JD container.
    return { text: (document.body && document.body.innerText) || "", found: false };
  }

  function getJdText() { return getJd().text; }

  // Readable only when we actually matched a JD container (body fallback alone
  // doesn't count — that's how listing/search pages get rejected).
  function jdReadable() {
    const j = getJd();
    return j.found && j.text.trim().length >= 200;
  }

  const hashStr = (s) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  };

  // Stable per-job key (so re-scoring updates one history entry, not many).
  function recordMeta() {
    const meta = getJobMeta();
    let key = ((meta.company || "") + "|" + (meta.title || "")).toLowerCase().replace(/[^a-z0-9|]/g, "");
    if (key.replace(/\|/g, "").length < 3) key = "jd" + hashStr(getJdText().slice(0, 2000));
    return { jobKey: key, title: meta.title, company: meta.company };
  }

  const isLinkedIn = () => /(^|\.)linkedin\.com$/i.test(location.hostname);

  // Pull job title + company off a LinkedIn job page (for the apply-direct link).
  function getJobMeta() {
    const pick = (sels) => {
      for (const s of sels) {
        const el = document.querySelector(s);
        const t = el && el.innerText && el.innerText.trim();
        if (t) return t.split("\n")[0].trim();
      }
      return "";
    };
    return {
      title: pick([
        ".job-details-jobs-unified-top-card__job-title",
        ".jobs-unified-top-card__job-title",
        "h1",
      ]),
      company: pick([
        ".job-details-jobs-unified-top-card__company-name a",
        ".job-details-jobs-unified-top-card__company-name",
        ".jobs-unified-top-card__company-name a",
        ".jobs-unified-top-card__company-name",
        ".job-details-jobs-unified-top-card__primary-description-container a",
        "a[href*='/company/']", // robust fallback: the company link on the page
      ]),
    };
  }

  // Build the hardened "Apply directly…" link element.
  function injectCompanyLink(cardEl, url, company) {
    if (cardEl.querySelector("#aepply-company-link")) return;
    if (!/^https?:\/\//i.test(url)) return; // only http(s) — no javascript:/data: URLs
    const wrap = document.createElement("div");
    wrap.style.cssText = "margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid #eee";
    const co = (company || "").replace(/\(.*$/, "").trim(); // drop "(…)"
    const a = document.createElement("a");
    a.id = "aepply-company-link";
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.cssText = "color:#2563eb;font-weight:700;text-decoration:none";
    a.textContent = `Apply directly on ${co} career site →`; // textContent = no HTML injection
    wrap.appendChild(a);
    cardEl.insertBefore(wrap, cardEl.firstChild); // top of the card, always visible
  }

  // For LinkedIn Easy Apply jobs, add a link to the company's own career site.
  // The AI review supplies the URL directly (explicitUrl); the basic score
  // falls back to a resolved search.
  function addCompanySiteLink(cardEl, explicitUrl) {
    if (!isLinkedIn()) return;
    if (detectApplyType(collectApplyControls()) !== "easy") return;
    const meta = getJobMeta();
    if (!meta.company) return;
    if (explicitUrl) { injectCompanyLink(cardEl, explicitUrl, meta.company); return; }
    safeSend({ type: "AEPPLY_FIND_JOB", title: meta.title, company: meta.company }, (res) => {
      if (res && res.url) injectCompanyLink(cardEl, res.url, meta.company);
    });
  }

  // ---- UI ------------------------------------------------------------------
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

  // Compact "æ" icon button with a liveness-colored ring. Clicking it reviews fit.
  const RING = { active: "#1e8e3e", uncertain: "#f9ab00", expired: "#d93025", neutral: "#cbd5e1" };
  const RING_TITLE = {
    active: "Live posting — click to review your fit",
    uncertain: "Not validated — click to review your fit",
    expired: "Likely closed — click to review your fit",
    neutral: "Review my résumé against this job",
  };
  function scoreButton(ring = "neutral") {
    const btn = document.createElement("button");
    btn.id = "aepply-score-btn";
    btn.textContent = "æ";
    btn.title = RING_TITLE[ring] || RING_TITLE.neutral;
    btn.style.cssText = [
      "box-sizing:border-box", "width:44px", "height:44px", "border-radius:50%",
      "background:#2563eb", "color:#fff", `border:4px solid ${RING[ring] || RING.neutral}`,
      "box-shadow:0 2px 8px rgba(0,0,0,.22)", "cursor:pointer", "padding:0", "margin:0",
      // dead-center the glyph
      "display:flex", "align-items:center", "justify-content:center",
      "font-family:system-ui,sans-serif", "font-weight:700", "font-size:19px", "line-height:1",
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
    // Ctrl/⌘-click the æ bubble → open settings.
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      safeSend({ type: "AEPPLY_OPEN_OPTIONS" });
      return;
    }
    proceedScore(e.currentTarget);
  }

  function proceedScore(btn) {
    // Resilient guard: if we can't read a real JD, say so instead of scoring junk.
    if (!jdReadable()) { renderUnreadable(); return; }
    // Ask the background (which holds the key) whether AI is configured — the
    // key itself never enters this content script's context.
    safeSend({ type: "AEPPLY_HAS_AI" }, (res) => {
      if (res && res.hasAI) aiReview(btn);
      else basicScore(btn);
    });
  }

  function renderUnreadable() {
    const c = ensureCard();
    const old = document.getElementById("aepply-deep-out");
    if (old) old.remove();
    const div = document.createElement("div");
    div.id = "aepply-deep-out";
    div.innerHTML =
      `<b>Couldn't read this job</b><br><span style="color:#5f6368">` +
      `Open the full job posting (a single job, not a results list) and let it finish loading, then tap æ again.</span>`;
    c.appendChild(div);
  }

  // Terms notice — shown automatically once per page load until accepted.
  let termsShown = false;
  function maybeShowTerms() {
    if (termsShown) return;
    chrome.storage.local.get("termsAccepted").then(({ termsAccepted }) => {
      if (termsAccepted === TERMS_VERSION) return;
      termsShown = true;
      const c = ensureCard();
      if (document.getElementById("aepply-terms")) return;
      const box = document.createElement("div");
      box.id = "aepply-terms";
      box.style.cssText = "font-size:12px;color:#3c4043;line-height:1.5";
      box.innerHTML =
        `<b>Before you use æpply</b><br>` +
        `æpply gives <b>guidance, not guarantees</b> — fit scores, live/closed status, and AI reviews can be wrong, so always verify a job and your application yourself. ` +
        `æpply is not affiliated with LinkedIn or any AI provider. AI review sends the job text and your résumé (contact details removed) to the provider you choose, under their terms. ` +
        `Your data stays on your device; we run no servers and accept no liability for outcomes. ` +
        `<a id="aepply-terms-full" href="#" style="color:#2563eb;font-weight:600">Read full terms →</a>`;
      const agree = document.createElement("button");
      agree.textContent = "I agree";
      agree.style.cssText = "margin-top:10px;width:100%;padding:8px;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer;font:600 13px system-ui";
      agree.addEventListener("click", () => {
        chrome.storage.local.set({ termsAccepted: TERMS_VERSION });
        const card = document.getElementById("aepply-score-card");
        if (card) card.remove();
      });
      box.appendChild(agree);
      c.appendChild(box);
      const full = document.getElementById("aepply-terms-full");
      if (full) full.addEventListener("click", (ev) => { ev.preventDefault(); safeSend({ type: "AEPPLY_OPEN_TERMS" }); });
    });
  }

  function basicScore(btn) {
    btn.textContent = "…";
    btn.disabled = true;
    btn.style.opacity = "0.7";
    const started = Date.now();
    safeSend({ type: "AEPPLY_SCORE", jdText: getJdText(), ...recordMeta() }, (res) => {
      const wait = Math.max(0, 900 - (Date.now() - started));
      setTimeout(() => {
        btn.textContent = "æ";
        btn.disabled = false;
        btn.style.opacity = "1";
        renderScore(res);
      }, wait);
    });
  }

  // AI review as the default action when a key is configured (consent once).
  function aiReview(btn) {
    chrome.storage.local.get("byokConsent").then(({ byokConsent }) => {
      if (byokConsent) runDeep(btn);
      else showConsent(btn);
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

    // Real score → offer the optional AI deep review + apply-direct link.
    if (res && res.verdict && res.score !== null) {
      c.appendChild(deepReviewButton());
      addCompanySiteLink(c);
    }

    const link = document.getElementById("aepply-open-opts");
    if (link) link.addEventListener("click", (ev) => {
      ev.preventDefault();
      safeSend({ type: "AEPPLY_OPEN_OPTIONS" });
    });
  }

  // ---- BYOK deep review ----------------------------------------------------
  function deepReviewButton() {
    const b = document.createElement("button");
    b.id = "aepply-deep-btn";
    b.textContent = "✨ Deep æ review";
    b.style.cssText = [
      "margin-top:12px", "width:100%", "background:#111827", "color:#fff", "border:0",
      "padding:9px", "border-radius:8px", "cursor:pointer", "font:600 13px system-ui",
    ].join(";");
    b.addEventListener("click", onDeepClick);
    return b;
  }

  function onDeepClick(e) { aiReview(e.currentTarget); }

  // A card for AI output — reuses the basic score card if present, else makes one.
  function ensureCard() {
    let c = document.getElementById("aepply-score-card");
    if (!c) {
      c = card();
      ensurePanel().appendChild(c);
    }
    return c;
  }

  function showConsent(btn) {
    const c = ensureCard();
    if (document.getElementById("aepply-consent")) return;
    const box = document.createElement("div");
    box.id = "aepply-consent";
    box.style.cssText = "margin-top:10px;padding:10px;border:1px solid #f9ab00;border-radius:8px;background:#fff8e1;color:#3c4043;font-size:12px";
    box.innerHTML = "<b>One-time heads up</b><br>This sends the job description and your résumé " +
      "<b>(contact details removed)</b> to your AI provider. Free tiers may use it for training.<br>";
    const ok = document.createElement("button");
    ok.textContent = "Continue";
    ok.style.cssText = "margin:8px 6px 0 0;padding:6px 12px;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer";
    const no = document.createElement("button");
    no.textContent = "Cancel";
    no.style.cssText = "margin-top:8px;padding:6px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer";
    ok.addEventListener("click", () => { chrome.storage.local.set({ byokConsent: true }); box.remove(); runDeep(btn); });
    no.addEventListener("click", () => box.remove());
    box.append(ok, no);
    c.appendChild(box);
  }

  function runDeep(btn) {
    const orig = btn.textContent;          // "æ" (bubble) or "✨ Deep AI review"
    btn.textContent = orig === "æ" ? "…" : "✨ Reviewing…";
    btn.disabled = true;
    btn.style.opacity = "0.7";
    safeSend({ type: "AEPPLY_DEEP_REVIEW", jdText: getJdText(), ...recordMeta() }, (res) => {
      btn.textContent = orig;
      btn.disabled = false;
      btn.style.opacity = "1";
      renderDeep(res);
    });
  }

  // Passphrase prompt when the encrypted key is locked (once per browser session).
  function renderUnlock(card) {
    const div = document.createElement("div");
    div.id = "aepply-deep-out";
    div.style.cssText = "margin-top:10px;padding-top:10px;border-top:1px solid #eee";
    div.innerHTML = `<b>🔐 Unlock your AI key</b><br><span style="color:#5f6368">Enter your passphrase (once per browser session).</span>`;
    const inp = document.createElement("input");
    inp.type = "password"; inp.placeholder = "passphrase";
    inp.style.cssText = "width:100%;margin-top:8px;padding:7px;border:1px solid #ccc;border-radius:6px;box-sizing:border-box";
    const btn = document.createElement("button");
    btn.textContent = "Unlock & review";
    btn.style.cssText = "margin-top:8px;width:100%;padding:8px;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer";
    const err = document.createElement("div");
    err.style.cssText = "color:#c5221f;margin-top:6px;font-size:12px";
    const submit = () => {
      btn.disabled = true; btn.textContent = "Unlocking…";
      safeSend({ type: "AEPPLY_UNLOCK", passphrase: inp.value }, (r) => {
        btn.disabled = false; btn.textContent = "Unlock & review";
        if (r && r.ok) { const b = document.getElementById("aepply-score-btn"); if (b) runDeep(b); }
        else err.textContent = "Wrong passphrase. Try again.";
      });
    };
    btn.addEventListener("click", submit);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    div.append(inp, btn, err);
    card.appendChild(div);
    inp.focus();
  }

  function renderDeep(res) {
    const card = ensureCard();
    const old = document.getElementById("aepply-deep-out");
    if (old) old.remove();
    if (res && res.error === "locked") { renderUnlock(card); return; }
    const div = document.createElement("div");
    div.id = "aepply-deep-out";
    div.style.cssText = "margin-top:10px;padding-top:10px;border-top:1px solid #eee";

    if (!res || res.error) {
      const code = res && res.error;
      const msg = code === "no-byok" ? "Add your AI key in settings to use deep review."
        : code === "no-resume" ? "Add your résumé in settings first."
        : code || "Something went wrong.";
      div.innerHTML = `<span style="color:#c5221f">${escapeHtml(msg)}</span>` +
        (code === "no-byok" ? ` <a id="aepply-open-opts2" href="#" style="color:#2563eb;font-weight:600">Settings →</a>` : "");
    } else {
      const icon = pickDomainIcon(getJobMeta().title || getJdText().slice(0, 300));
      div.innerHTML = `<div style="font:800 16px/1.2 system-ui;margin-bottom:4px">${icon} æ review</div>` +
        formatAi(res.text, res.score);
    }
    card.appendChild(div);
    // Apply-direct link — prefer the URL the AI returned, else resolve one.
    if (res && !res.error) addCompanySiteLink(card, res.careerUrl);
    const l = document.getElementById("aepply-open-opts2");
    if (l) l.addEventListener("click", (ev) => { ev.preventDefault(); safeSend({ type: "AEPPLY_OPEN_OPTIONS" }); });
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (m) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));
  const mdLite = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");

  // One domain-appropriate icon based on the role (no emoji spam).
  function pickDomainIcon(text) {
    const s = " " + String(text).toLowerCase() + " ";
    if (/\b(robotic|robotics|humanoid|unmanned|autonomous (system|vehicle)|\bslam\b|\bros\b)\b/.test(s)) return "🤖";
    if (/\b(nurse|clinical|medical|health|pharma|patient|surgeon|physician|doctor|therapist|dental|biomed)\b/.test(s)) return "💉";
    if (/\b(software|developer|programmer|full[- ]?stack|front[- ]?end|back[- ]?end|devops|data scien|data engineer|machine learning|\bml\b|\bai\b|\bit\b|cloud|cyber|web dev)\b/.test(s)) return "💻";
    if (/\b(engineer|mechanical|electrical|hardware|mechatronic|aerospace|civil|manufacturing|chemical|automation|firmware)\b/.test(s)) return "⚙️";
    if (/\b(finance|financial|marketing|sales|account|consultant|business|operations|strategy|product manager|human resources|\bhr\b|recruit|analyst)\b/.test(s)) return "💼";
    if (/\b(design|designer|ux|ui|creative|brand)\b/.test(s)) return "🎨";
    return "📋";
  }

  // Render the AI review as pastel "bubbles" — one card per section.
  // `score` (when given) is the deterministic anchor used for the Verdict %.
  function formatAi(text, score) {
    const labels = ["Verdict", "Strengths", "Gaps", "Risks", "Tweaks", "Recommendation"];
    const labelRe = new RegExp("^(" + labels.join("|") + ")\\s*:\\s*(.*)$", "i");
    const splitItems = (s) =>
      s.split(/\s*;\s*|\s+\d+[.)]\s+|\s+[-•]\s+/).map((x) => x.trim()).filter(Boolean);
    const esc = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

    // Group lines into sections.
    const sections = [];
    let cur = null;
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(labelRe);
      if (m) { cur = { name: m[1], lines: [] }; sections.push(cur); if (m[2]) cur.lines.push(m[2]); }
      else { if (!cur) { cur = { name: "", lines: [] }; sections.push(cur); } cur.lines.push(line.replace(/^[-•]\s*/, "")); }
    }

    const THEME = {
      verdict:        { bg: "#e8f0fe", fg: "#1f3a5f", head: "#1967d2" }, // pastel blue
      strengths:      { bg: "#f3e8fd", fg: "#46286e", head: "#7b3fe4" }, // pastel purple
      gaps:           { bg: "#fde8ef", fg: "#7a2447", head: "#c5226c" }, // pastel pink
      risks:          { bg: "#fde8ef", fg: "#7a2447", head: "#c5226c" }, // pastel pink
      tweaks:         { bg: "#fef6da", fg: "#5c4a00", head: "#b07c00" }, // pastel yellow
      recommendation: { bg: "#e8f0fe", fg: "#1f3a5f", head: "#1967d2" },
      "":             { bg: "#f1f3f4", fg: "#3c4043", head: "#5f6368" },
    };
    const bulletKind = /^(strengths|gaps|risks|tweaks)$/i;

    let html = "";
    for (const sec of sections) {
      const key = sec.name.toLowerCase();
      const t = THEME[key] || THEME[""];
      let body = "";

      if (key === "verdict") {
        const joined = sec.lines.join(" ");
        // Strip any % the model emitted; prefer the deterministic anchor score.
        const pm = joined.match(/(\d{1,3})\s*%\s*(?:fit)?\s*[—–\-:.]*\s*([\s\S]*)$/i);
        const pct = (typeof score === "number") ? score : (pm ? +pm[1] : null);
        const reasonText = pm ? pm[2] : joined;
        if (pct !== null) {
          const c = pct >= 70 ? "#137333" : pct >= 45 ? "#b06000" : "#c5221f";
          body += `<div style="font:800 26px/1 system-ui;color:${c};margin-bottom:6px">${pct}%` +
            `<span style="font:600 14px/1 system-ui"> fit</span></div>`;
          let reason = reasonText.trim()
            .replace(/^fit\b/i, "")          // drop the model's own "fit"
            .replace(/^[\s.,;:—–\-]+/, "")   // and any leading punctuation
            .trim();
          if (reason) {
            const first = reason.match(/^.*?[.!?](\s|$)/); // keep it concise
            if (first && first[0].trim().length >= 25) reason = first[0].trim();
            else if (reason.length > 160) reason = reason.slice(0, 157).replace(/\s+\S*$/, "") + "…";
            reason = reason.charAt(0).toUpperCase() + reason.slice(1);
            body += `<div>${esc(reason)}</div>`;
          }
        } else body += `<div>${esc(joined)}</div>`;
      } else if (bulletKind.test(key)) {
        body += sec.lines.flatMap(splitItems)
          .map((i) => `<div style="display:flex;gap:6px;margin:3px 0"><span style="flex:none">•</span><span>${esc(i)}</span></div>`).join("");
      } else {
        body += sec.lines.map((l) => `<div style="margin-bottom:3px">${esc(l)}</div>`).join("");
      }

      const heading = sec.name
        ? `<div style="font:700 11px system-ui;color:${t.head};text-transform:uppercase;letter-spacing:.4px;margin-bottom:5px">${esc(sec.name)}</div>`
        : "";
      html += `<div style="background:${t.bg};color:${t.fg};border-radius:12px;padding:10px 12px;margin-bottom:8px">${heading}${body}</div>`;
    }
    return html;
  }

  // ---- orchestration -------------------------------------------------------
  // æ button: ALWAYS shown. Its RING encodes liveness on ALL portals:
  // green = active, yellow = unverified, red = closed, grey = still checking.
  function render(ring) {
    const panel = ensurePanel();
    const keepCard = document.getElementById("aepply-score-card");
    panel.innerHTML = "";
    panel.appendChild(scoreButton(ring || "neutral"));
    if (keepCard) panel.appendChild(keepCard); // don't lose an open review
  }

  function runLiveness(controls) {
    const payload = { status: 0, finalUrl: location.href, bodyText: document.body.innerText || "", applyControls: controls };
    safeSend({ type: "AEPPLY_LIVENESS", payload }, (verdict) => {
      if (verdict) render(verdict.result);
    });
  }

  // Returns true once "settled" (nothing more to wait for), so polling can stop.
  function evaluate() {
    if (!document.body) return false;
    maybeShowTerms(); // one-time T&C notice at page start, until accepted
    const linkedin = isLinkedIn();
    const controls = collectApplyControls();
    const applyType = detectApplyType(controls);

    if (linkedin) {
      // Easy Apply is a LinkedIn concept. Embedded ("Apply on company site") =
      // unverified, because the real status lives on the company's site.
      if (applyType === "embedded") { render("uncertain"); return true; }
      if (applyType === "easy") { render("neutral"); runLiveness(controls); return true; }
      render("neutral"); // still hydrating — keep polling for the apply type
      return false;
    }

    // Every other portal: validate liveness on the actual posting.
    render("neutral");
    runLiveness(controls);
    return true;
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

  // Click anywhere outside the æ window closes the open review card.
  document.addEventListener("click", (e) => {
    const panel = document.getElementById(PANEL_ID);
    if (!panel || panel.contains(e.target)) return; // ignore clicks inside the æ window
    const c = document.getElementById("aepply-score-card");
    if (c) c.remove();
  }, true);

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
