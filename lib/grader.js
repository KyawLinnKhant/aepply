// lib/grader.js — local résumé-vs-JD scoring. No LLM, no key, no network.
// Skills-vocabulary approach (not raw word overlap) so the score is meaningful:
// we only count skills that actually appear in the JD, then check the résumé.
// The vocabulary is intentionally a starter set — extensible later from
// O*NET/ESCO. Single source of truth; background imports this, content renders.

// Canonical skills. Multi-word entries are matched as phrases.
const SKILLS = [
  // languages (bare "go"/"r"/"c" excluded — they match ordinary words; use "golang")
  "python","javascript","typescript","java","c++","c#","golang","rust","ruby","php","scala","kotlin","swift","matlab","sql","bash",
  // web / frameworks
  "react","angular","vue","node.js","express","django","flask","fastapi","spring","rails",".net","next.js","svelte","graphql","rest",
  // data / ml
  "machine learning","deep learning","computer vision","natural language processing","nlp","pytorch","tensorflow","keras","scikit-learn",
  "pandas","numpy","data analysis","data science","statistics","llm","transformers","cuda","opencv","reinforcement learning",
  // cloud / devops
  "aws","azure","gcp","docker","kubernetes","terraform","ci/cd","jenkins","github actions","linux","kafka","redis","postgresql","mongodb","elasticsearch",
  // robotics / hardware (domain-relevant)
  "ros","ros2","slam","gazebo","moveit","control systems","embedded systems","firmware","plc","cad","solidworks","sensor fusion","motion planning","robotics",
  // product / general professional
  "project management","agile","scrum","stakeholder management","product management","data visualization","tableau","power bi","excel",
  "team leadership","communication","problem solving","git","jira","api design","microservices","testing","automation",
];

// Variant → canonical. Found variants are normalized so "k8s" counts as kubernetes.
const SYNONYMS = {
  // "cv"/"dl" excluded — ambiguous (CV the document, dl = download).
  "js": "javascript", "ts": "typescript", "k8s": "kubernetes", "ml": "machine learning",
  "nlp": "natural language processing", "golang": "golang",
  "postgres": "postgresql", "nodejs": "node.js", "node": "node.js", "gha": "github actions",
  "sklearn": "scikit-learn", "ros 2": "ros2",
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Find which canonical skills appear in a block of text.
export function extractSkills(text = "") {
  const lower = " " + String(text).toLowerCase().replace(/[^a-z0-9+#.\s-]/g, " ") + " ";
  const found = new Set();

  // Search for the literal `needle` in the text; record the `canonical` skill.
  // (For synonyms the needle is the variant, e.g. "k8s", canonical "kubernetes".)
  const consider = (needle) => {
    const canonical = SYNONYMS[needle] || needle;
    if (needle.includes(" ") || needle.includes(".")) {
      if (lower.includes(" " + needle + " ") || lower.includes(needle)) found.add(canonical);
    } else {
      const re = new RegExp("(^|[^a-z0-9+#])" + escapeRe(needle) + "([^a-z0-9+#]|$)");
      if (re.test(lower)) found.add(canonical);
    }
  };

  for (const s of SKILLS) consider(s.toLowerCase());
  for (const v of Object.keys(SYNONYMS)) consider(v);
  return found;
}

// Score the résumé against the JD. Returns { score, matched, missing, jdCount }.
export function scoreResume(jdText = "", resumeText = "") {
  const jd = extractSkills(jdText);
  if (jd.size === 0) return { score: null, matched: [], missing: [], jdCount: 0 };

  const resume = extractSkills(resumeText);
  const resumeLower = String(resumeText).toLowerCase();

  const matched = [], missing = [];
  for (const k of jd) {
    if (resume.has(k) || resumeLower.includes(k)) matched.push(k);
    else missing.push(k);
  }
  const score = Math.round((100 * matched.length) / jd.size);
  return { score, matched, missing, jdCount: jd.size };
}

// Turn a score into a plain-language verdict + actionable recommendation.
export function fitVerdict(score) {
  if (score === null) {
    return { band: "unknown", label: "Couldn't read the job",
      recommendation: "Open the full job description on the page, then score again." };
  }
  if (score >= 70) {
    return { band: "strong", label: "Strong fit",
      recommendation: "You cover most of what they want — apply, and mirror the job's exact wording for the skills you already have." };
  }
  if (score >= 45) {
    return { band: "moderate", label: "Moderate fit",
      recommendation: "Worth a shot if you're interested — tailor your résumé to surface the gaps below before applying." };
  }
  return { band: "weak", label: "Weak fit",
    recommendation: "Likely a stretch. Only apply if you have experience for the gaps that isn't on your résumé yet — and add it first." };
}
