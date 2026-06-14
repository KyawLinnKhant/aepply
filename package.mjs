// package.mjs — zip only the files Chrome needs, into aepply.zip
import { execSync } from "node:child_process";
import { rmSync, existsSync } from "node:fs";

const OUT = "aepply.zip";
if (existsSync(OUT)) rmSync(OUT);

// Files/dirs that ship in the extension. Dev-only files are excluded.
const include = [
  "manifest.json",
  "background.js",
  "resolver.js",
  "companies.json",
  "options.html",
  "options.js",
  "popup.html",
  "popup.js",
  "terms.html",
  "terms.js",
  "content",
  "lib",
  "vendor",
  "icons"
];

execSync(`zip -r ${OUT} ${include.join(" ")}`, { stdio: "inherit" });
console.log(`\n✓ Built ${OUT} — upload this to the Chrome Web Store.`);
