// lib/grader.js — local résumé-vs-JD scoring. No LLM, no key, no network.
// Skills-vocabulary approach (not raw word overlap) so the score is meaningful:
// we only count skills that actually appear in the JD, then check the résumé.
// Broad multi-domain vocabulary (tech, data, healthcare, finance, marketing,
// business, design, legal, HR, ops, trades, science, professional). Generic
// single words are avoided in favour of phrases to reduce false positives.
// Single source of truth; background imports this, content renders.

const SKILLS = [
  // ── software languages (bare "go"/"r"/"c" excluded — use golang/rstudio) ──
  "python","javascript","typescript","java","c++","c#","golang","rust","ruby","php","scala","kotlin","swift","matlab","sql","bash","perl","objective-c","dart","html","css","sass","rstudio",
  // web / frameworks
  "react","angular","vue","node.js","express","django","flask","fastapi","spring boot","rails",".net","next.js","svelte","graphql","rest api","laravel","asp.net","redux","jquery",
  // data / ml / analytics
  "machine learning","deep learning","computer vision","natural language processing","nlp","pytorch","tensorflow","keras","scikit-learn",
  "pandas","numpy","data analysis","data science","statistics","llm","transformers","cuda","opencv","reinforcement learning",
  "data engineering","etl","apache spark","hadoop","airflow","databricks","snowflake","bigquery","tableau","power bi","looker","data visualization",
  "sas","spss","predictive modeling","a/b testing","feature engineering","business intelligence",
  // cloud / devops
  "aws","azure","gcp","docker","kubernetes","terraform","ci/cd","jenkins","github actions","linux","kafka","redis","postgresql","mongodb","elasticsearch",
  "ansible","prometheus","grafana","microservices","devops","site reliability","nginx","serverless",
  // cybersecurity
  "penetration testing","network security","incident response","vulnerability assessment","encryption","threat modeling","ethical hacking","iso 27001","owasp",
  // robotics / hardware / engineering
  "ros","ros2","slam","gazebo","moveit","control systems","embedded systems","firmware","plc","cad","solidworks","autocad","catia","sensor fusion","motion planning","robotics",
  "fpga","verilog","vhdl","pcb design","mechatronics","lidar","mechanical design","electrical engineering","finite element analysis",
  // autonomy / unmanned systems / AV
  "perception","navigation","autonomous navigation","path planning","unmanned systems","machine vision","autonomous systems","sensor systems","communication systems",
  "nav2","isaac sim","isaac lab","mujoco","sim2real","imitation learning","edge ai","jetson","datalink","ekf","kalman filter","cybersecurity",
  // healthcare / medical
  "patient care","nursing","phlebotomy","medication administration","electronic health records","epic","cerner","hipaa","clinical documentation","vital signs",
  "cpr","bls","acls","wound care","triage","medical coding","icd-10","pharmacology","infection control","iv therapy","patient assessment","care planning",
  // finance / accounting
  "financial modeling","financial analysis","accounting","bookkeeping","accounts payable","accounts receivable","gaap","ifrs","quickbooks","financial reporting",
  "budgeting","forecasting","auditing","tax preparation","payroll","reconciliation","cpa","cfa","valuation","equity research","risk management","cost accounting","variance analysis",
  // marketing / sales
  "digital marketing","seo","sem","content marketing","social media marketing","google analytics","google ads","email marketing","copywriting","brand management",
  "market research","lead generation","crm","salesforce","hubspot","marketing automation","campaign management","public relations","b2b sales","account management",
  "cold calling","sales strategy","conversion optimization","growth marketing","marketing strategy",
  // business / management / operations
  "project management","agile","scrum","kanban","stakeholder management","product management","program management","business analysis","process improvement",
  "lean","six sigma","change management","strategic planning","operations management","vendor management","p&l management","jira","confluence","asana",
  "requirements gathering","business development","team leadership","people management","mentoring","cross-functional collaboration","roadmapping",
  // design / creative
  "ui design","ux design","user research","wireframing","prototyping","figma","sketch","adobe xd","photoshop","illustrator","indesign","after effects","premiere pro",
  "graphic design","motion graphics","typography","design systems","interaction design","web design","3d modeling","blender","video editing",
  // legal
  "contract law","legal research","litigation","compliance","due diligence","intellectual property","corporate law","legal writing","regulatory compliance","contract negotiation",
  // hr / recruiting
  "recruiting","talent acquisition","onboarding","employee relations","performance management","benefits administration","applicant tracking","sourcing","interviewing","workday",
  // education
  "curriculum development","lesson planning","classroom management","instructional design","e-learning","tutoring",
  // operations / supply chain / manufacturing
  "supply chain management","logistics","inventory management","procurement","warehouse management","demand planning","erp","distribution","fleet management",
  "quality control","quality assurance","iso 9001","manufacturing","production planning","lean manufacturing","continuous improvement",
  // customer service
  "customer service","customer support","technical support","zendesk","customer success","call center",
  // science / research
  "research","laboratory","experimental design","qualitative research","quantitative research","literature review","grant writing","pcr","cell culture","clinical trials","biostatistics",
  // skilled trades / facilities
  "welding","plumbing","hvac","carpentry","machining","cnc","blueprint reading","forklift","osha","preventive maintenance","troubleshooting","calibration",
  // tools / office
  "git","microsoft office","powerpoint","microsoft word","vba","sharepoint","google workspace",
  // professional / soft
  "communication","problem solving","critical thinking","time management","adaptability","collaboration","presentation","leadership","attention to detail","decision making","conflict resolution","public speaking","negotiation",
];

// Variant → canonical. Found variants are normalized so "k8s" counts as kubernetes.
// Kept conservative — ambiguous abbreviations (cv, dl, hr, word) are excluded.
const SYNONYMS = {
  "js": "javascript", "ts": "typescript", "k8s": "kubernetes", "ml": "machine learning",
  "nlp": "natural language processing", "postgres": "postgresql", "nodejs": "node.js",
  "node": "node.js", "gha": "github actions", "sklearn": "scikit-learn", "ros 2": "ros2",
  "ehr": "electronic health records", "ux": "ux design", "ui": "ui design",
  "qa": "quality assurance", "qc": "quality control",
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Find which canonical skills appear in a block of text.
export function extractSkills(text = "") {
  // keep + # . / & so skills like c++, c#, node.js, ci/cd, a/b testing, p&l match
  const lower = " " + String(text).toLowerCase().replace(/[^a-z0-9+#.\/&\s-]/g, " ") + " ";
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
