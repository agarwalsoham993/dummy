// test-only stand-in for the setup bridge: keys live in memory, every call is recorded in window.__calls
const { contextBridge } = require("electron");
let keys = [{ id: "k1", name: "Default", last4: "wxyz" }], order = [], saved = null;
const calls = [];
// which system the page pretends to run on (--smoke-os=darwin|win32; Linux when absent)
const os = (process.argv.find((a) => a.startsWith("--smoke-os=")) || "").slice(11) || "linux";
const FEATURES = os === "darwin" ? { agyBackend: true, wakeWord: true, screenControl: true, gnomeShortcuts: false }
  : os === "win32" ? { agyBackend: false, wakeWord: false, screenControl: false, gnomeShortcuts: false } : { agyBackend: true, wakeWord: true, screenControl: true, gnomeShortcuts: true };
const SHORTCUTS = os === "darwin" ? "Cmd+Option+C open" : "Ctrl+Alt+C open";
contextBridge.exposeInMainWorld("__calls", () => calls);
contextBridge.exposeInMainWorld("setup", {
  get: async () => ({ settings: { backend: "gemini-api", model: "", vault: "/v", useNotes: true, reactClaude: false, roam: true, pointer: true, water: true, activity: "normal", chatDays: 30, models: order, dailyLimit: 0, wake: false, wakeNames: "claude" }, listen: { installed: true, state: "off" },
    saved: { "gemini-api": true }, keys, status: { agy: { installed: true, signed_in: true }, claude: { installed: false }, vault_exists: true }, providerKeys: { gemini: true }, features: FEATURES, shortcuts: SHORTCUTS, firstRun: false, autostart: false, paths: {} }),
  calibrate: async (names) => { calls.push(["calibrate", names]); return { heard: "dom" }; },
  providerKey: async (id, value) => { calls.push(["providerKey", id, value ? "<secret>" : ""]); return { error: null }; },
  grants: async () => [],
  browse: async () => null, test: async () => ({ seconds: 1 }), action: async (n) => { calls.push(["action", n]); return { ok: true }; },
  save: async (s, secret) => { calls.push(["save", s.models, s.dailyLimit, secret, s.wake, s.wakeNames, s.providers]); return { ok: true }; },
  keys: async (op, a, b) => {
    calls.push([op, a, op === "add" || op === "update" ? "<secret>" : b]);
    if (op === "add") keys = [...keys, { id: "k" + (keys.length + 1), name: a, last4: String(b).slice(-4) }];
    if (op === "rename") keys = keys.map((k) => (k.id === a ? { ...k, name: b } : k));
    if (op === "remove") keys = keys.filter((k) => k.id !== a);
    return { ok: true, keys, order, models: op === "models" ? [{ name: "gemini-flash-lite-latest", label: "Flash-Lite" }, { name: "gemini-flash-latest", label: "Flash" }] : undefined };
  },
});
