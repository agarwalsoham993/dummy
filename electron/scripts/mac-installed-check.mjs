// The INSTALLED Dom (~/Applications/Dom.app) on a real Mac, started and reopened the way a person does it: with `open`, like Finder.
// Used by .github/workflows/mac.yml on a throwaway Mac: it writes a test settings file, so do not run it on a Mac you use.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
if (process.platform !== "darwin" || !process.env.CI) { console.log("skipped: only for a hosted Mac"); process.exit(0); }
const bundle = join(homedir(), "Applications", "Dom.app"), conf = join(homedir(), "Library", "Application Support", "desktop-companion"), port = 9377;
const py = readFileSync(join(homedir(), ".clawd", "app", "electron", ".python"), "utf8").trim();
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pids = () => spawnSync("pgrep", ["-f", `^${bundle}/Contents/MacOS/`]).stdout.toString().trim();
const quit = async () => { for (const p of pids().split("\n").filter(Boolean)) process.kill(Number(p), "SIGTERM"); for (let i = 0; i < 40 && pids(); i++) await wait(250); };
const pages = async () => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).filter((t) => t.type === "page");
const page = async (name, tries = 80) => { for (let i = 0; i < tries; i++) { const p = (await pages()).find((t) => t.url.includes(name)); if (p) return p; await wait(250); } return null; };
const open = (...args) => execFileSync("open", [bundle, ...(args.length ? ["--args", ...args] : [])]);
const kind = () => execFileSync("lsappinfo", ["info", "-only", "ApplicationType", "-app", "com.clawd.companion"]).toString().trim();

await quit();
rmSync(join(conf, "companion.json"), { force: true });
open(`--remote-debugging-port=${port}`);
check("first start opens Settings, so a new user knows what to do", await page("setup.html"), JSON.stringify(await pages()));
open();
await wait(1000);
check("opening it again during setup keeps Settings and starts no second copy", (await page("setup.html")) && pids().split("\n").length === 1, pids());
await quit();
check("it quits when asked", !pids());

mkdirSync(conf, { recursive: true });
writeFileSync(join(conf, "companion.json"), JSON.stringify({ backend: "multi", providers: [], useNotes: false, vault: join(tmpdir(), "none"), water: false, roam: false, reactClaude: false }));
open(`--remote-debugging-port=${port}`);
check("the mascot and the panel show on a normal start", (await page("index.html")) && (await page("home.html")));
await wait(2500);
check("no Dock icon once the mascot is on the screen", /UIElement/.test(kind()), kind());
const home = await page("home.html");
await fetch(`http://127.0.0.1:${port}/json/close/${home.id}`); await wait(1000);
check("the panel can be closed", !(await pages()).some((t) => t.url.includes("home.html")));
open();
check("opening Dom again from Applications brings the panel back", await page("home.html", 30));
check("...still without a Dock icon, as one app", /UIElement/.test(kind()) && pids().split("\n").length === 1, kind() + pids());

// The shortcuts, pressed as real key events from outside Dom (the test's shell may post them), and the sign-in switch.
const run = async (name, expression) => { // evaluates in one of Dom's own pages
  const ws = new WebSocket((await page(name)).webSocketDebuggerUrl);
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const d = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
  ws.close();
  return d.result?.result?.value;
};
const press = async (code) => { // Cmd+Option+<key>: down and up, with the modifiers held
  const p = spawnSync(py, ["-c", `import sys, time; sys.path.insert(0, sys.argv[1]); import remote_mac as m; a = m.load(); assert a["AXIsProcessTrusted"]()
for down in (True, False):
    e = a["CGEventCreateKeyboardEvent"](None, int(sys.argv[2]), down); a["CGEventSetFlags"](e, m.MOD_FLAGS["cmd"] | m.MOD_FLAGS["alt"]); a["CGEventPost"](0, e); time.sleep(0.05)`, join(homedir(), ".clawd", "app", "electron", "scripts"), String(code)]);
  if (p.status) console.log("       " + p.stderr); await wait(1500);
};
const open0 = await run("index.html", "form.hidden");
await press(8);
check("Cmd+Option+C opens the chat", open0 === true && (await run("index.html", "form.hidden")) === false);
// the microphone and the screenshot would ask for a permission nobody can answer here: note the click, then stop it
await run("index.html", `window.hits = []; for (const [n, b] of [["speak", micBtn], ["screenshot", shotBtn]]) b.addEventListener("click", (e) => { hits.push(n); e.stopImmediatePropagation(); }, true); 0`);
await press(9); await press(1);
check("Cmd+Option+V and S reach the microphone and the screenshot", (await run("index.html", "hits.join()")) === "speak,screenshot", await run("index.html", "hits.join()"));
await press(7);
const card = await run("index.html", "!actBox.hidden && actText.textContent");
await run("index.html", "actNo.click()"); await wait(1000);
check("Cmd+Option+X only asks: Control is off until a person approves, and stays off after Deny", /^Take control of your screen/.test(card) && (await run("index.html", "Boolean(prefs.screen)")) === false, String(card));
const btm = () => spawnSync("sudo", ["-n", "sfltool", "dumpbtm"]).stdout.toString();
const flip = (on) => run("home.html", `window.home.autostart(${on}).then(() => new Promise((r) => setTimeout(() => r(document.getElementById("autostart").checked), 1500)))`);
check("'Start when I sign in' stays on, and macOS lists Dom", (await flip(true)) === true && btm().includes("com.clawd.companion"), btm().slice(0, 1500));
check("...and switches off again", (await flip(false)) === false);

// The menu-bar icon: a real click on it, then a real click on an item of the menu it opens.
const menu = async (item) => {
  const p = spawnSync(py, [join(import.meta.dirname, "mac-menubar.py"), pids(), item], { timeout: 60000 });
  console.log("       " + (p.stdout + " " + p.stderr).trim().replace(/\n/g, " | ")); await wait(1500);
  return p.status === 0;
};
await fetch(`http://127.0.0.1:${port}/json/close/${(await page("home.html")).id}`); await wait(1000);
const gone = !(await pages()).some((t) => t.url.includes("home.html"));
check("a click on the menu-bar icon opens its menu, and 'Show the panel' there does it", gone && (await menu("Show the panel")) && (await page("home.html", 30)));
check("'Quit' in that menu quits Dom", (await menu("Quit")) && !pids(), pids());
open(); await wait(4000); // running again, for the update step
check("and it starts again afterwards", pids());

// Whose Accessibility permission counts for the click helper? A copy of the app (its own id, no permission given) starts the same
// Python that the test's own shell can start. macOS must judge the helper by the app that started it. Nothing is granted or reset.
const probe = join(homedir(), "Applications", "DomProbe.app"), out = join(tmpdir(), "dom-probe.json");
const code = 'import ctypes; f = ctypes.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices").AXIsProcessTrusted; f.restype = ctypes.c_bool; print(f())';
rmSync(out, { force: true });
execFileSync("cp", ["-R", bundle, probe]);
execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :CFBundleIdentifier com.clawd.probe", join(probe, "Contents", "Info.plist")]);
writeFileSync(join(probe, "Contents", "Resources", "app", "main.cjs"), `const { app, systemPreferences } = require("electron");
app.whenReady().then(() => { const r = require("node:child_process").spawnSync(${JSON.stringify(py)}, ["-c", ${JSON.stringify(code)}]);
require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ app: systemPreferences.isTrustedAccessibilityClient(false), helper: { True: true, False: false }[r.status === 0 ? r.stdout.toString().trim() : ""], err: r.stderr.toString() })); app.exit(0); });`);
writeFileSync(join(probe, "Contents", "Resources", "app", "package.json"), '{"name":"dom-probe","version":"1.0.0","main":"main.cjs"}');
execFileSync("codesign", ["--force", "--deep", "--sign", "-", probe], { stdio: "ignore" });
execFileSync("open", ["-n", probe]);
let got = null;
for (let i = 0; i < 80 && !got; i++) { await wait(250); try { got = JSON.parse(readFileSync(out, "utf8")); } catch {} }
const shell = spawnSync(py, ["-c", code]).stdout.toString().trim() === "True";
check("the click helper has exactly the Accessibility permission of the app that starts it", got && typeof got.helper === "boolean" && got.app === got.helper, JSON.stringify(got));
console.log(`       started by the shell: ${shell}; by the app: ${JSON.stringify(got)}` + (shell && got && !got.helper ? "  -> the app decides, not Python" : "  (not conclusive here: both the same)"));
rmSync(probe, { recursive: true, force: true });
console.log(bad ? `${bad} FAILED` : "all ok"); // Dom is left running: the update step needs that
process.exit(bad ? 1 : 0);
