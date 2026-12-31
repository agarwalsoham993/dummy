// Last step of an install: keeps the two packages Dom loads (Electron, and gsap for the mascot's moves) and removes the rest, which only
// builds Dom or belongs to the older chat app in this repository. Less on the disk, and no unused library that could have a security hole.
// Usage: node slim.mjs <the electron folder>. `npm ci` brings everything back.
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
const mods = join(process.argv[2] ?? "", "node_modules"), keep = new Set(["electron", "gsap", ".bin"]);
if (!process.argv[2] || ![...keep].every((k) => existsSync(join(mods, k))) || !existsSync(join(process.argv[2], "dist", "companion.js"))) { console.error("slim: not a finished build, nothing removed"); process.exit(1); }
for (const d of readdirSync(mods)) if (!keep.has(d)) rmSync(join(mods, d), { recursive: true, force: true });
for (const b of readdirSync(join(mods, ".bin"))) if (!/^electron(\.cmd|\.ps1)?$/.test(b)) rmSync(join(mods, ".bin", b), { force: true });
