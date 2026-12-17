// Rule 1 of the voice guard: the wake name is ignored while sound plays or nobody is here (pure). Run: node scripts/voice-guard-smoke.mjs
import { selftest } from "../dist/companion-voice-guard.js";
selftest();
console.log("voice guard ok");
