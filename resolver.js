// resolver.js — pure functions, no Chrome APIs, so they're easy to test.

// ATS domains we bias the search toward. Order = rough priority.
export const ATS_DOMAINS = [
  "myworkdayjobs.com",
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.lever.co",
  "jobs.ashbyhq.com",
  "eightfold.ai",
  "icims.com",
  "smartrecruiters.com",
  "workable.com",
  "bamboohr.com",
  "successfactors.com",
  "taleo.net"
];

// Split a selection like "Design Engineer at Dyson" into { title, company }.
// Handles: "Title at Company", "Title @ Company", "Title - Company",
// "Title, Company", "Title | Company", and "Company - Title" (LinkedIn search rows).
export function parseSelection(raw) {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  if (!text) return { title: "", company: "", ok: false };

  // Strongest signal: "<title> at <company>" / "<title> @ <company>"
  let m = text.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (m) return clean(m[1], m[2]);

  // Delimiter forms. We can't always know which side is the company, so we
  // guess: the side that looks more like a role name is the title.
  for (const sep of [" - ", " – ", " — ", " | ", ", "]) {
    const i = text.indexOf(sep);
    if (i === -1) continue;
    const left = text.slice(0, i);
    const right = text.slice(i + sep.length);
    if (looksLikeRole(left) && !looksLikeRole(right)) return clean(left, right);
    if (looksLikeRole(right) && !looksLikeRole(left)) return clean(right, left);
    return clean(left, right); // default: left = title
  }

  // No separator at all — treat the whole thing as a query, no company split.
  return { title: text, company: "", ok: true };
}

const ROLE_WORDS = /\b(engineer|developer|manager|designer|scientist|analyst|lead|director|intern|architect|consultant|specialist|researcher|technician|coordinator|officer|head|vp|cto|ceo|founder|associate|principal|staff|senior|junior|graduate)\b/i;

function looksLikeRole(s) {
  return ROLE_WORDS.test(s);
}

function clean(title, company) {
  return {
    title: title.replace(/\s+/g, " ").trim(),
    company: company.replace(/\s+/g, " ").trim(),
    ok: true
  };
}

// Build the URL we navigate to.
// - If the company is in the curated map → direct jump to its career portal.
// - Otherwise → DuckDuckGo "I'm Feeling Ducky" (leading \), which redirects
//   straight to the top result (the company's own careers site) instead of a
//   search-results page.
export function buildUrl({ title, company }, curatedMap = {}, rawSelection = "") {
  const key = normalizeCompany(company);
  const entry = key && curatedMap[key];

  if (entry && entry.searchUrl) {
    return entry.searchUrl.replace("{q}", encodeURIComponent(title || rawSelection));
  }

  // Basic-mode fallback (no AI): a normal search that reliably opens. The AI
  // review supplies the real career-portal URL directly when a key is set.
  const who = cleanQuery(company || rawSelection || title);
  return "https://duckduckgo.com/?q=" + encodeURIComponent(who + " careers");
}

// Strip noise that hurts recall: parentheticals, slashes, stray punctuation.
function cleanQuery(s) {
  return (s || "")
    .replace(/\([^)]*\)/g, " ") // drop "(Home Team Science & Technology Agency)"
    .replace(/[\/|–—-]+/g, " ") // slashes/dashes → spaces
    .replace(/[",]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCompany(name) {
  return (name || "")
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|gmbh|corp|co|the)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}
