// The instant-command grammar (companion-instant.ts): pure, no Electron. Run: node scripts/instant-smoke.mjs
import { selftest } from "../dist/companion-instant.js";
selftest();
console.log("instant ok");
