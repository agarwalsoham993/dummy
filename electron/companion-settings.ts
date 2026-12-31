// Companion settings (plain JSON) and secrets (encrypted with the OS keyring via safeStorage).
// A secret goes in from the setup page and out only to brain.py's stdin; it is never sent back to a page.
import { OS } from "./platform.js";
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Backend = "agy" | "claude" | "gemini-api" | "multi"; // multi: several providers at once, see ProviderSetting
export const PROVIDER_IDS = ["agy", "claude", "codex", "gemini", "openrouter", "cohere", "ollama"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
/** One connected provider. The list's ORDER is the priority; the next one answers when one is out of quota or down. */
export interface ProviderSetting { id: ProviderId; enabled: boolean; model: string; capDay?: number; capMonth?: number } // caps: US$ a paid provider may spend (unset = Dom's default)
/** What "no subscription needed" sets up: free tiers first, the model on this computer last. No paid CLI is added. */
export const FREE_FIRST: ProviderSetting[] = [
  { id: "gemini", enabled: true, model: "" }, { id: "openrouter", enabled: true, model: "openrouter/free" },
  { id: "cohere", enabled: true, model: "" }, { id: "ollama", enabled: true, model: "" },
];
export interface Settings {
  backend: Backend;
  model: string; // "" = the backend's default
  vault: string;
  useNotes: boolean; // personal mode: answer from the vault (redacted) or not at all
  reactClaude: boolean; // mirror Claude Code activity; reads tool names from its local logs
  roam: boolean; // walks along the bottom of the screen and plays at the edges when idle
  water: boolean; // hourly drink-water reminder
  wakeStrict: boolean; // ignore the wake name while this computer plays sound or nobody has touched it for 5 minutes
  voiceAuto: boolean; // a name-started spoken QUESTION is answered without Enter (never an action: those always wait for Enter)
  pointer: boolean; // Control screen shows an orange ring where it is about to click or scroll
  pos: { x: number; y: number } | null; // where the mascot was left (window top-left while closed)
  activity: "calm" | "normal" | "lively"; // how often it plays while you use the laptop
  chatDays: number; // chats not opened for this long are deleted (0 = never); starred chats are kept
  providers: ProviderSetting[]; // backend "multi": who may answer, in priority order (keys are stored apart, encrypted)
  models: { keyId: string; model: string }[]; // Gemini models in the order to try: the next one answers when one fails
  permission: "manual" | "plan" | "auto"; // how a plan is approved (risky steps always ask)
  batterySaver: boolean; // calmer and slower while on battery power
  wake: boolean; // listen (on this computer only) for the name below and then take a spoken request
  name: string; // what the assistant is called (shown everywhere, answered to by voice)
  wakeNames: string; // the name(s) Dom answers to, e.g. "claude, clawed"
  textSize: "normal" | "large" | "larger"; // scale of the chat panel's text: 1, 1.2, 1.4 (the window sizes itself to the page, so nothing clips)
  dailyLimit: number; // requests per day the usage dial counts against when Google has not said (0 = unknown)
}

const DEFAULTS: Settings = {
  backend: "multi", // free tiers first, then the local model (a person who connects a subscription CLI adds it in Setup)
  model: "",
  vault: join(homedir(), "Obsidian", "Main"),
  useNotes: true,
  reactClaude: false,
  roam: true,
  water: true,
  pointer: true,
  wakeStrict: true,
  voiceAuto: false,
  pos: null,
  activity: "normal",
  chatDays: 30,
  providers: FREE_FIRST,
  models: [],
  permission: "plan",
  textSize: "normal",
  dailyLimit: 0,
  wake: false,
  name: "Dom",
  wakeNames: "", // other spellings it should also answer to
  batterySaver: true,
};
const settingsFile = () => join(app.getPath("userData"), "companion.json");
const secretsFile = () => join(app.getPath("userData"), "secrets.json");

export function isFirstRun() {
  return !existsSync(settingsFile());
}

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

// written beside the file and renamed over it: a crash mid-write can never leave the credentials half-written or empty
function writeSecrets(all: object) {
  const tmp = `${secretsFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
  renameSync(tmp, secretsFile());
}

function loadSecrets(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(secretsFile(), "utf8"));
  } catch {
    return {};
  }
}

// Refuses rather than storing a key in plain text when no keyring is available.
export function saveSecret(backend: Backend, value: string): string | null {
  if (!safeStorage.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === "basic_text") {
    return "No system keyring available, so the key would be stored in plain text. Not saved.";
  }
  if (backend === "gemini-api") { const r = addKey("Default", value); return "error" in r ? r.error : null; } // kept for older callers
  const all = loadSecrets();
  all[backend] = safeStorage.encryptString(value.trim()).toString("base64");
  writeSecrets(all);
  return null;
}

// ---------- named Gemini keys ----------
// secrets.json: { "claude": enc, "keys": [{ id, name, enc }] }. An older single "gemini-api" entry becomes the key
// "Default" the first time it is read. A page only ever gets names and the last four characters.
export interface KeyInfo { id: string; name: string; last4: string }
interface StoredKey { id: string; name: string; enc: string }

function loadKeys(): StoredKey[] {
  const all = loadSecrets() as Record<string, unknown>;
  const keys = Array.isArray(all.keys) ? (all.keys as StoredKey[]) : [];
  if (typeof all["gemini-api"] === "string" && all["gemini-api"]) { // migrate: the old single key is kept, not dropped
    keys.unshift({ id: "k" + Date.now().toString(36), name: "Default", enc: all["gemini-api"] as string });
    delete all["gemini-api"];
    all.keys = keys;
    writeSecrets(all);
  }
  return keys;
}

function storeKeys(keys: StoredKey[]) {
  const all = loadSecrets() as Record<string, unknown>;
  all.keys = keys;
  writeSecrets(all);
}

export const keyringOk = () => safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== "basic_text";
const decrypt = (enc: string) => { try { return safeStorage.decryptString(Buffer.from(enc, "base64")); } catch { return ""; } };
const cleanName = (n: unknown) => (typeof n === "string" ? n.trim().slice(0, 40) : "");

export function listKeys(): KeyInfo[] {
  return loadKeys().map((k) => ({ id: k.id, name: k.name, last4: decrypt(k.enc).slice(-4) }));
}

export function readKey(id: string): string {
  const k = loadKeys().find((x) => x.id === id);
  return k ? decrypt(k.enc) : "";
}

export function addKey(name: unknown, value: unknown): { id: string } | { error: string } {
  if (typeof value !== "string" || !value.trim() || value.length > 4096) return { error: "Paste the API key first." };
  if (!keyringOk()) return { error: "No system keyring available, so the key would be stored in plain text. Not saved." };
  const keys = loadKeys();
  const nm = cleanName(name) || `Key ${keys.length + 1}`;
  if (keys.some((k) => k.name === nm)) return { error: "A key with that name already exists." };
  const id = "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  storeKeys([...keys, { id, name: nm, enc: safeStorage.encryptString(value.trim()).toString("base64") }]);
  return { id };
}

export function renameKey(id: unknown, name: unknown): string | null {
  const keys = loadKeys(), k = keys.find((x) => x.id === id), nm = cleanName(name);
  if (!k || !nm) return "Give the key a name.";
  if (keys.some((x) => x.id !== id && x.name === nm)) return "A key with that name already exists.";
  k.name = nm;
  storeKeys(keys);
  return null;
}

export function updateKey(id: unknown, value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 4096) return "Paste the new key first.";
  if (!keyringOk()) return "No system keyring available, so the key would be stored in plain text. Not saved.";
  const keys = loadKeys(), k = keys.find((x) => x.id === id);
  if (!k) return "No such key.";
  k.enc = safeStorage.encryptString(value.trim()).toString("base64");
  storeKeys(keys);
  return null;
}

export function removeKey(id: unknown): boolean {
  const keys = loadKeys();
  if (!keys.some((x) => x.id === id)) return false;
  storeKeys(keys.filter((x) => x.id !== id));
  return true;
}

/** Models that can chat, from the key's own list (GET /models, key in a header, every page). */
export async function fetchModels(id: string): Promise<{ models: { name: string; label: string }[] } | { error: string }> {
  const key = readKey(id);
  if (!key) return { error: "That key is not available." };
  const out: { name: string; label: string }[] = [];
  let token = "";
  try {
    for (let page = 0; page < 10; page++) {
      const url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200" + (token ? "&pageToken=" + encodeURIComponent(token) : "");
      const r = await fetch(url, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) return { error: r.status === 400 || r.status === 403 ? "Google rejected this key." : `Google answered ${r.status}.` };
      const j = (await r.json()) as { models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string };
      for (const m of j.models ?? []) out.push(...chatModel(m));
      token = j.nextPageToken ?? "";
      if (!token) break;
    }
  } catch (e) {
    return { error: "Could not reach Google: " + (e as Error).name };
  }
  return { models: sortModels(out) };
}

// not for chat: embeddings, speech, image and video generation, live audio, answer-quality models
const NOT_CHAT = /embed|tts|image|imagen|veo|live|aqa|audio|robotics|computer-use|native-dialog|learnlm/i;
export function chatModel(m: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }) {
  const name = (m.name ?? "").replace(/^models\//, "");
  if (!/^gemini/.test(name) || NOT_CHAT.test(name) || !m.supportedGenerationMethods?.includes("generateContent")) return [];
  return [{ name, label: m.displayName || name }];
}

/** Cheap and fast first (flash-lite, flash), pro last, `-latest` aliases ahead of pinned versions. */
export function sortModels<T extends { name: string }>(list: T[]): T[] {
  const rank = (n: string) => (/lite/.test(n) ? 0 : /flash/.test(n) ? 1 : /pro/.test(n) ? 3 : 2) * 2 + (/latest$/.test(n) ? 0 : 1);
  return [...list].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}

// ---------- keys of the other providers (OpenRouter, Cohere): secrets.json "pkeys", encrypted like the rest ----------
const KEYED = new Set<string>(["openrouter", "cohere"]);
export function saveProviderKey(id: unknown, value: unknown): string | null {
  if (typeof id !== "string" || !KEYED.has(id)) return "That provider has no key to save.";
  if (typeof value !== "string" || !value.trim() || value.length > 4096) return "Paste the key first.";
  if (!keyringOk()) return "No system keyring available, so the key would be stored in plain text. Not saved.";
  const all = loadSecrets() as Record<string, unknown>;
  all.pkeys = { ...(all.pkeys as object | undefined), [id]: safeStorage.encryptString(value.trim()).toString("base64") };
  writeSecrets(all);
  return null;
}
export function readProviderKey(id: string): string {
  const enc = ((loadSecrets() as Record<string, unknown>).pkeys as Record<string, string> | undefined)?.[id];
  return enc ? decrypt(enc) : "";
}
export const hasProviderKey = (id: string) => Boolean(readProviderKey(id));

/** The providers a page may send: known ids once each, a bounded model name. */
const capOf = (k: "capDay" | "capMonth", v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? { [k]: Math.min(v, 10000) } : {});
export function cleanProviders(raw: unknown): ProviderSetting[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((p) => {
    const id = (p as { id?: unknown })?.id;
    if (typeof id !== "string" || !(PROVIDER_IDS as readonly string[]).includes(id) || seen.has(id)) return [];
    seen.add(id);
    return [{ id: id as ProviderId, enabled: (p as { enabled?: unknown }).enabled !== false,
      model: typeof (p as { model?: unknown }).model === "string" ? (p as { model: string }).model.trim().slice(0, 100) : "",
      ...capOf("capDay", (p as Record<string, unknown>).capDay), ...capOf("capMonth", (p as Record<string, unknown>).capMonth) }];
  });
}

export function hasSecret(backend: Backend) {
  if (backend === "multi") return true; // each provider checks its own key
  return backend === "gemini-api" ? loadKeys().length > 0 : Boolean(loadSecrets()[backend]);
}

export function readSecret(backend: Backend): string {
  if (backend === "multi") return "";
  if (backend === "gemini-api") return readKey(loadKeys()[0]?.id ?? ""); // the first key: voice and the default brain
  const enc = loadSecrets()[backend];
  if (!enc) return "";
  try {
    return safeStorage.decryptString(Buffer.from(enc, "base64"));
  } catch {
    return "";
  }
}

export const TEXT_SCALE = { normal: 1, large: 1.2, larger: 1.4 } as const;
