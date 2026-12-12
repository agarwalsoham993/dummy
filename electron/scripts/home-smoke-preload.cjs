// test-only stand-in for the home panel's bridge: the state lives here, every call is recorded in window.__calls
const { contextBridge } = require("electron");
const calls = [];
let state = { on: true, name: "Dom", text: "Dom · Gemini API · ready", autostart: false, shortcuts: "Ctrl/Cmd+Alt+C open · V speak · S screenshot" }, push = () => {};
contextBridge.exposeInMainWorld("__calls", () => calls);
contextBridge.exposeInMainWorld("home", {
  get: async () => state,
  power: async (on) => { calls.push(["power", on]); state = { ...state, on, text: `Dom · Gemini API · ${on ? "ready" : "asleep"}` }; push(state); },
  autostart: async (on) => { calls.push(["autostart", on]); state = { ...state, autostart: on }; push(state); },
  go: async (what) => { calls.push(["go", what]); },
  onState: (fn) => { push = fn; },
});
