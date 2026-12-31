// Fails when a package Dom keeps after an install (see slim.mjs) has a known security hole. The older chat app's packages are not
// Dom's and are only counted. Run: node scripts/audit-dom.mjs
import { spawnSync } from "node:child_process";
const r = spawnSync("npm", ["audit", "--json"], { cwd: import.meta.dirname + "/..", maxBuffer: 5e7, shell: process.platform === "win32" });
const { vulnerabilities: v, error } = JSON.parse(r.stdout.toString() || "{}");
if (!v) { console.error("npm audit gave no answer:", error ?? r.stderr.toString()); process.exit(1); }
const ours = ["electron", "gsap"].filter((n) => v[n]);
console.log(`Dom's own packages: ${ours.length ? ours.map((n) => `${n} (${v[n].severity})`).join(", ") : "none known"}. In the rest of the repository: ${Object.keys(v).length - ours.length}.`);
process.exit(ours.length ? 1 : 0);
