// Two things about the INSTALLED Dom on a real Mac that were left to a person before:
//   1. the names macOS hands to VoiceOver for every control of every window (what it reads aloud; how it sounds is not checked)
//   2. the real microphone prompt: it appears with Dom's own reason, and after "Don't Allow" Dom says what to do. Nothing is granted.
// Only on a throwaway Mac: it writes a test settings file and refuses the microphone. Run by .github/workflows/mac.yml.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
if (process.platform !== "darwin" || !process.env.CI) { console.log("skipped: only for a hosted Mac"); process.exit(0); }
const bundle = join(homedir(), "Applications", "Dom.app"), conf = join(homedir(), "Library", "Application Support", "desktop-companion"), port = 9378;
const py = readFileSync(join(homedir(), ".clawd", "app", "electron", ".python"), "utf8").trim(), ax = join(import.meta.dirname, "mac-menubar.py");
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pids = () => spawnSync("pgrep", ["-f", `^${bundle}/Contents/MacOS/`]).stdout.toString().trim();
const quit = async () => { for (const p of pids().split("\n").filter(Boolean)) process.kill(Number(p), "SIGTERM"); for (let i = 0; i < 40 && pids(); i++) await wait(250); };
const pages = async () => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).filter((t) => t.type === "page");
const page = async (name) => { for (let i = 0; i < 80; i++) { const p = (await pages()).find((t) => t.url.includes(name)); if (p) return p; await wait(250); } throw new Error("no window " + name); };
const js = async (name, expression) => {
  const ws = new WebSocket((await page(name)).webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const d = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
  ws.close(); return d.result?.result?.value;
};
const shot = (n) => { if (process.env.SHOTS) spawnSync("screencapture", ["-x", join(process.env.SHOTS, n + ".png")]); };
await quit();
mkdirSync(conf, { recursive: true });
writeFileSync(join(conf, "companion.json"), JSON.stringify({ backend: "multi", providers: [], useNotes: false, vault: join(tmpdir(), "none"), water: false, roam: false, reactClaude: false }));
execFileSync("open", [bundle, "--args", `--remote-debugging-port=${port}`]);
await page("home.html"); await page("index.html"); await wait(1500);
// the start panel steps aside for the others, so it is read first
const names = () => { const p = spawnSync(py, [ax, pids(), "--names"], { timeout: 120_000 }); if (p.status) console.log("       " + p.stderr); try { return JSON.parse(p.stdout.toString()); } catch { return []; } };
const found = names().map(([, r, n]) => ["start panel", r, n]);
await js("index.html", `if (form.hidden) mascot.click(); window.companion.openDashboard("day"); window.companion.openSettings(); 0`);
await page("dashboard.html"); await page("setup.html"); await wait(3000); shot("windows");
found.push(...names());
const by = {}; for (const [w, role, n] of found) (by[w] ??= []).push([role, n]);
console.log("       " + Object.entries(by).map(([w, l]) => `${w || "(no title)"}: ${l.length}`).join(", "));
check("macOS sees the controls of the start panel, the chat, the dashboard and Settings", ["start panel", "Dom", "Dom dashboard", "Dom settings"].every((w) => by[w]?.length >= 3), JSON.stringify(by).slice(0, 1500));
const nameless = found.filter(([, , n]) => !n.trim());
check(`every one of the ${found.length} controls has a name for VoiceOver`, found.length > 30 && !nameless.length, JSON.stringify(nameless).slice(0, 1500));

// the microphone prompt, answered "Don't Allow" with a real click
await js("index.html", `document.getElementById("mic").click(); 0`);
let press = null;
const major = Number(execFileSync("sw_vers", ["-productVersion"]).toString().split(".")[0]);
await wait(3000); shot("prompt");
const asking = await js("index.html", "bubble.innerText");
check("while macOS waits for an answer, Dom says what to do", /choose Allow in its window/.test(asking), asking);
for (let i = 0; i < 40 && press?.status !== 0; i++) {
  await wait(500);
  for (const pid of spawnSync("pgrep", ["-x", "UserNotificationCenter"]).stdout.toString().trim().split("\n").filter(Boolean)) { press = spawnSync(py, [ax, pid, "--press", "Don't Allow"], { timeout: 30_000 }); if (press.status === 0) break; }
}
// GitHub's macOS 26 machines show this prompt to no app at all (run 53007489936: a tiny app that is not Dom got none either), so there only the message above can be checked
if (!press && major >= 26) console.log("  --   not checked: this machine shows no microphone prompt to any app");
else {
  const said = press?.stdout.toString() ?? "";
  check("macOS asks for the microphone, with Dom's name and reason, and 'Don't Allow' can be chosen", press?.status === 0 && /Dom/.test(said) && said.includes("Dom listens when you ask it to speak"), said + (press?.stderr ?? "no prompt window"));
  await wait(2000); shot("refused");
  const bubble = await js("index.html", "bubble.innerText");
  check("after that Dom says how to allow it, and does not record", /Allow Microphone for Dom in System Settings/.test(bubble) && (await js("index.html", `document.getElementById("mic").classList.contains("live")`)) === false, bubble);
}
await quit();
execFileSync("open", [bundle]); await wait(3000); // running again, for the update step
console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
