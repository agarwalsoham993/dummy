// test-only stand-in for the setup bridge: keys live in memory, every call is recorded in window.__calls
const { contextBridge } = require("electron");
let keys = [{ id: "k1", name: "Default", last4: "wxyz" }], order = [], saved = null;
const calls = [];
contextBridge.exposeInMainWorld("__calls", () => calls);
contextBridge.exposeInMainWorld("setup", {
  get: async () => ({ settings: { backend: "gemini-api", model: "", vault: "/v", useNotes: true, reactClaude: false, roam: true, water: true, activity: "normal", chatDays: 30, models: order, dailyLimit: 0, wake: false, wakeNames: "claude" }, listen: { installed: true, state: "off" },
    saved: { "gemini-api": true }, keys, status: { agy: { installed: true, signed_in: true }, claude: { installed: false }, vault_exists: true }, providerKeys: { gemini: true }, features: { agyBackend: true }, firstRun: false, autostart: false, paths: {} }),
  calibrate: async (names) => { calls.push(["calibrate", names]); return { heard: "dom" }; },
  providerKey: async (id, value) => { calls.push(["providerKey", id, value ? "<secret>" : ""]); return { error: null }; },
  grants: async () => [],
  dashboard: async () => ({ rows: [{ id: "openrouter", enabled: true, model: "", today: { n: 3, err: 1, tokens: 120 }, total: { n: 9, err: 2, fallback: 1, tokens: 900, avgMs: 1500 }, lastError: "OpenRouter 429", cooling: 90 }], openrouter: { usageUsd: 0.5, dailyUsd: 0.1, remainingUsd: 4.5 } }),
  browse: async () => null, test: async () => ({ seconds: 1 }), action: async () => ({ ok: true }),
  save: async (s, secret) => { calls.push(["save", s.models, s.dailyLimit, secret, s.wake, s.wakeNames, s.providers]); return { ok: true }; },
  keys: async (op, a, b) => {
    calls.push([op, a, op === "add" || op === "update" ? "<secret>" : b]);
    if (op === "add") keys = [...keys, { id: "k" + (keys.length + 1), name: a, last4: String(b).slice(-4) }];
    if (op === "rename") keys = keys.map((k) => (k.id === a ? { ...k, name: b } : k));
    if (op === "remove") keys = keys.filter((k) => k.id !== a);
    return { ok: true, keys, order, models: op === "models" ? [{ name: "gemini-flash-lite-latest", label: "Flash-Lite" }, { name: "gemini-flash-latest", label: "Flash" }] : undefined };
  },
});
