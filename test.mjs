import { parseSelection, buildUrl } from "./resolver.js";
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
check("unknown company -> google search",
  u.startsWith("https://www.google.com/search?q="), true);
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
