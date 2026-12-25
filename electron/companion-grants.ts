// Remembered permissions: "always allow this" for steps that are routine, never for anything that sends or pays.
// A grant is a key like "launch:spotify.desktop" or "return-unknown". The file holds only keys and counts (no text).
// Hard floor: submit, send, pay, a new line and secret fields never get a key (grantKey returns null for them).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CACHE_DIR } from "./companion-log.js";

const FILE = () => join(CACHE_DIR, "permissions.json");
const OFFER_AFTER = 2; // approvals of the same routine step before "Always allow" is offered (never granted silently)
const HARD = /^(submit|submit-post|submit-label|late-submit|return-compose|newline|hand-over|vague-click|may-send)$/; // reason codes that always ask

type Store = { allow: string[]; seen: Record<string, number> };
let cache: Store | null = null;

function load(): Store {
  if (cache) return cache;
  try {
    const d = JSON.parse(readFileSync(FILE(), "utf8"));
    cache = { allow: Array.isArray(d.allow) ? d.allow.filter((k: unknown) => typeof k === "string").slice(0, 200) : [],
      seen: d.seen && typeof d.seen === "object" ? d.seen : {} };
  } catch {
    cache = { allow: [], seen: {} };
  }
  return cache;
}

function save() {
  try {
    mkdirSync(dirname(FILE()), { recursive: true, mode: 0o700 });
    const tmp = FILE() + ".tmp";
    writeFileSync(tmp, JSON.stringify(load()), { mode: 0o600 });
    renameSync(tmp, FILE());
  } catch {}
}

/** The key a step can be remembered under, or null when it must always ask. `why` is the step's risk reason code. */
export function grantKey(step: { do: string; id?: string }, whyCode: string | null): string | null {
  if (whyCode && (HARD.test(whyCode) || whyCode === "launch-unknown")) return null;
  if (step.do === "launch") return /^[\w.+ -]{1,120}\.(desktop|app|lnk)$/.test(step.id ?? "") ? `launch:${step.id}` : null;
  if (whyCode === "return-unknown") return "return-unknown";
  return null;
}

export const isAllowed = (key: string | null) => Boolean(key && load().allow.includes(key));
export const listGrants = () => [...load().allow];

/** The user approved this routine step once more. Returns true when "Always allow" should be offered next time. */
export function noteApproval(key: string): boolean {
  const s = load();
  s.seen[key] = (s.seen[key] ?? 0) + 1;
  save();
  return s.seen[key] >= OFFER_AFTER && !s.allow.includes(key);
}

export const shouldOffer = (key: string | null) => Boolean(key && !isAllowed(key) && (load().seen[key] ?? 0) >= OFFER_AFTER);

export function allow(key: string) {
  const s = load();
  if (!s.allow.includes(key)) s.allow.push(key);
  save();
}

export function revoke(key: string) {
  const s = load();
  s.allow = s.allow.filter((k) => k !== key);
  delete s.seen[key];
  save();
}

export const resetGrants = () => { cache = null; }; // tests: re-read the file
