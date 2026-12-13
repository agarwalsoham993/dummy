/**
 * Fixed overhead of the screen-control engine: runs the fake-screen scenarios with an instant "model" and instant
 * approvals, so what is measured is the engine's own waiting (hide, settle, launch and typing pauses), not the AI.
 * Run: COMPANION_FAKE_SCREEN=1 sh scripts/headless.sh ./node_modules/.bin/electron scripts/act-bench.mjs
 * Prints one JSON line: ms per scenario. Real portal latency and the model are not part of it.
 */
import { BrowserWindow, app } from "electron";
import { join } from "node:path";
process.env.COMPANION_FAKE_SCREEN = "1";
app.on("window-all-closed", () => {});
const here = import.meta.dirname;
app.whenReady().then(async () => {
const { act, registerAct, fakeSent, closePageWindow, setPermission } = await import("../dist/companion-act.js");
const w = new BrowserWindow({ show: true, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
await w.loadURL("data:text/html," + encodeURIComponent(`<script>window.companion.onActCard((id, t, o) => id && window.companion.actDecide(id, o.overview ? "all" : true));</script>`));
registerAct(() => w);
await closePageWindow();
setPermission("auto");
const scenarios = {
  // two looks, a scroll between, 30 characters typed
  scroll_and_type: [
    { more: true, actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "a".repeat(30) }, { do: "scroll", x: 500, y: 600, amount: 5 }] },
    { more: false, actions: [{ do: "click", x: 400, y: 500, what: "City" }, { do: "type", text: "b".repeat(30) }] }],
  // open an app, then click and type in it
  launch_and_type: [
    { more: true, actions: [{ do: "launch", app: "Spotify", id: "spotify_spotify.desktop" }] },
    { more: false, actions: [{ do: "click", x: 400, y: 100, what: "Search" }, { do: "type", text: "hello" }] }],
};
const out = {};
for (const [name, plans] of Object.entries(scenarios)) {
  let n = 0;
  const t = Date.now();
  fakeSent.length = 0;
  await act(`bench ${name}`, { request: async () => ({ say: "", skipped: [], ...(plans[n++] ?? { actions: [] }) }), mascot: () => w });
  out[name] = Date.now() - t;
}
console.log(JSON.stringify({ bench: out }));
app.exit(0);
});
