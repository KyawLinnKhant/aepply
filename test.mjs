import { parseSelection, buildUrl } from "./resolver.js";
import { classifyLiveness } from "./lib/liveness.js";
import { scoreResume, extractSkills, fitVerdict } from "./lib/grader.js";
import { stripPII } from "./lib/pii.js";
import { encryptSecret, decryptSecret } from "./lib/crypto.js";
import { readFileSync } from "node:fs";

const map = JSON.parse(readFileSync("./companies.json", "utf8"));
delete map._comment;

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = got === want;
  console.log(`${ok ? "✓" : "✗"} ${name}`);
  if (!ok) { console.log(`   got:  ${got}\n   want: ${want}`); fail++; } else pass++;
}

// --- parsing ---
let p = parseSelection("Design Engineer at Dyson");
check("parse 'at' title", p.title, "Design Engineer");
check("parse 'at' company", p.company, "Dyson");

p = parseSelection("Senior Backend Developer @ Stripe");
check("parse '@' company", p.company, "Stripe");

p = parseSelection("Dyson - Mechanical Engineer");
check("parse 'Company - Role' picks role", p.title, "Mechanical Engineer");
check("parse 'Company - Role' picks company", p.company, "Dyson");

p = parseSelection("Product Manager, Shopify");
check("parse comma company", p.company, "Shopify");

// --- url building ---
let u = buildUrl(parseSelection("Design Engineer at Dyson"), map);
check("curated company -> direct ATS",
  u, "https://careers.dyson.com/en-gb/job-search/?search=Design%20Engineer");

u = buildUrl(parseSelection("Robotics Engineer at Acme Robotics"), map);
check("unknown company -> duckduckgo search",
  u.startsWith("https://duckduckgo.com/?q="), true);
check("fallback url is http(s) only",
  /^https?:\/\//.test(u), true);
check("search is loose (no exact-phrase quotes)",
  decodeURIComponent(u).includes('"'), false);
check("search appends 'careers'",
  decodeURIComponent(u).includes("careers"), true);

// messy real LinkedIn selection must NOT dead-end with quotes/parentheticals
const messy = "HTX (Home Team Science & Technology Agency) Engineer / Lead Engineer - Robotics, Automation & Unmanned Systems";
u = buildUrl(parseSelection(messy), map, messy);
const decoded = decodeURIComponent(u);
check("messy selection strips parentheticals", decoded.includes("Home Team Science"), false);
check("messy selection has no quotes", decoded.includes('"'), false);
check("messy selection has no slashes", decoded.includes("/Lead") || decoded.includes("/ Lead"), false);

// --- liveness (ported from career-ops) ---
const longBody = "x".repeat(400);
check("expired: HTTP 410",
  classifyLiveness({ status: 410, bodyText: longBody }).result, "expired");
check("expired: 'no longer accepting applications'",
  classifyLiveness({ bodyText: "We are no longer accepting applications. " + longBody }).result, "expired");
check("expired: error=true redirect url",
  classifyLiveness({ finalUrl: "https://co.com/jobs?error=true", bodyText: longBody }).result, "expired");
check("active: visible Apply control",
  classifyLiveness({ bodyText: longBody, applyControls: ["Easy Apply", "Save"] }).result, "active");
check("expired: thin nav/footer-only page",
  classifyLiveness({ bodyText: "Home About Contact" }).result, "expired");
check("uncertain: content but no apply control",
  classifyLiveness({ bodyText: "Great role doing great things. " + longBody }).result, "uncertain");

// --- résumé scoring ---
check("extractSkills finds multiword + synonym",
  [...extractSkills("We use Machine Learning and k8s daily")].sort().join(","),
  "kubernetes,machine learning");

check("no false positive on bare 'go' / 'r'",
  [...extractSkills("I will go to the lab and r the results")].length, 0);
check("golang is still detected",
  extractSkills("Backend in Golang").has("golang"), true);

let s = scoreResume(
  "Required: Python, Kubernetes, PyTorch, machine learning.",
  "I built models in Python and PyTorch with strong machine learning background."
);
check("score: 3/4 skills matched", s.score, 75);
check("score: kubernetes is missing", s.missing.includes("kubernetes"), true);
check("score: python is matched", s.matched.includes("python"), true);

check("score: empty JD → null score",
  scoreResume("", "python developer").score, null);

// multi-domain vocabulary (not just tech)
const nurse = scoreResume(
  "Seeking RN with patient care, IV therapy, and EHR experience.",
  "Registered nurse skilled in patient care and IV therapy."
);
check("multi-domain: ≥3 nursing skills in JD", nurse.jdCount >= 3, true);
check("multi-domain: EHR flagged as a gap", nurse.missing.includes("electronic health records"), true);
const finance = scoreResume("Financial modeling, GAAP, and QuickBooks required.", "Experienced in financial modeling and GAAP reporting.");
check("multi-domain: finance skills matched", finance.matched.includes("financial modeling") && finance.matched.includes("gaap"), true);
check("multi-domain: QuickBooks flagged as a gap", finance.missing.includes("quickbooks"), true);

// --- fit verdict ---
check("verdict: 80 → strong", fitVerdict(80).band, "strong");
check("verdict: 55 → moderate", fitVerdict(55).band, "moderate");
check("verdict: 20 → weak", fitVerdict(20).band, "weak");
check("verdict: null → unknown", fitVerdict(null).band, "unknown");
check("verdict has a recommendation", typeof fitVerdict(80).recommendation === "string" && fitVerdict(80).recommendation.length > 0, true);

// --- PII stripping (before any LLM call) ---
const pii = stripPII("Jane Doe jane@mail.com +1 (415) 555-1234 github.com/jane https://x.com/j 12 Main Street. Python expert.");
check("pii: email removed", pii.includes("jane@mail.com"), false);
check("pii: phone removed", pii.includes("555-1234"), false);
check("pii: skills preserved", pii.includes("Python expert"), true);

// --- key encryption ---
const blob = await encryptSecret("sk-or-v1-secret-123", "hunter2");
check("crypto: stored blob hides the key", JSON.stringify(blob).includes("secret-123"), false);
check("crypto: correct passphrase decrypts", await decryptSecret(blob, "hunter2"), "sk-or-v1-secret-123");
let threw = false;
try { await decryptSecret(blob, "wrongpass"); } catch { threw = true; }
check("crypto: wrong passphrase fails", threw, true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
