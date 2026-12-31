// Hands-free flow in the page, and the rule that a voice alone never starts anything: the name is heard (a "wake"
// command), the recording stops by itself, and what was heard WAITS in the box for the Enter key. Only a question,
// and only when "answer spoken questions" is on, is asked by itself (after 3 s, Escape cancels). An action (Control
// on, a slash command, a web address) never runs from voice, whatever the setting says.
// Chromium's fake microphone, a stub transcription. Run: electron scripts/voice-smoke.mjs (~20 s per case: the fake
// microphone beeps, so the quiet-stop cap applies)
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.on("window-all-closed", () => {}); // a closed scenario window must not end the run
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
let log = [], said = "";
ipcMain.on("companion:listen-resume", () => log.push(["resume", Date.now()]));
ipcMain.handle("companion:is-command", (_e, text) => /^(mute|focus \d+)$/.test(text)); // what the main process does itself
let transcript = "what time is it";
ipcMain.handle("companion:transcribe", () => (log.push(["transcribe", Date.now()]), { text: transcript }));
let finishAnswer = () => {};
ipcMain.handle("companion:ask", (_e, q) => new Promise((resolve) => { // the answer stays pending until the test lets it finish
  log.push(["ask", Date.now(), q]);
  finishAnswer = () => resolve({ answer: "Noon.", filled: [], files: [] });
}));
let micAnswer = () => ({ ok: true });
ipcMain.handle("companion:mic-access", () => micAnswer()); // the microphone permission step (macOS asks; here it is granted)
for (const c of ["companion:act", "companion:batch"]) ipcMain.handle(c, (_e, q) => (log.push(["act", Date.now(), q]), { say: "", done: [], skipped: [] }));
for (const c of ["companion:history", "companion:chats", "companion:usage"]) ipcMain.handle(c, () => ({ turns: [], chats: [] }));
const wait = async (what, ms) => { const end = Date.now() + ms; while (Date.now() < end && !log.some((l) => l[0] === what)) await new Promise((r) => setTimeout(r, 200)); };

async function scenario(name, text, prefs, run) {
  log = []; transcript = text;
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "index.html"));
  w.webContents.send("prefs", prefs);
  const t0 = Date.now();
  w.webContents.send("command", "wake");
  await wait("transcribe", 25000);
  const tr = log.find((l) => l[0] === "transcribe");
  check(`${name}: the recording stopped by itself and was written down`, Boolean(tr) && tr[1] - t0 < 22000, JSON.stringify(log));
  await run(w, tr);
  w.destroy();
  await new Promise((r) => setTimeout(r, 500));
}

app.whenReady().then(async () => {
  // 0. macOS asks and nobody has answered yet: Dom says so, and goes on once it is allowed
  {
    let allow; micAnswer = () => new Promise((r) => (allow = () => r({ ok: true })));
    const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
    await w.loadFile(join(here, "..", "mascot", "index.html"));
    const js = (code) => w.webContents.executeJavaScript(code, true);
    await js(`document.getElementById("mic").click()`); await new Promise((r) => setTimeout(r, 2200));
    check("while macOS waits for an answer, Dom says what to do", /choose Allow/.test(await js("bubble.innerText")));
    check("...and records nothing", !(await js(`document.getElementById("mic").classList.contains("live")`)));
    allow(); await new Promise((r) => setTimeout(r, 1500));
    check("after Allow it listens, and says so", (await js(`document.getElementById("mic").classList.contains("live")`)) && /^Listening/.test(await js("bubble.innerText")));
    w.destroy(); micAnswer = () => ({ ok: true });
  }
  // 1. default: a spoken question only waits in the box
  await scenario("default", "what time is it", {}, async (w) => {
    await new Promise((r) => setTimeout(r, 4500)); // longer than the old 3 s auto-ask
    check("a spoken question is NOT asked by itself", !log.some((l) => l[0] === "ask" || l[0] === "act"), JSON.stringify(log));
    check("...it waits in the box for Enter", (await w.webContents.executeJavaScript(`document.getElementById("input").value`)) === "what time is it");
    check("...and the listener is told to resume", log.some((l) => l[0] === "resume"), JSON.stringify(log));
  });
  // 2. a spoken action with Control on: never runs, even when spoken questions are allowed
  await scenario("action", "open spotify and play some music", { screen: true, voiceAuto: true }, async (w) => {
    await new Promise((r) => setTimeout(r, 4500));
    check("a spoken action is NEVER started by voice (Control on, questions allowed)", !log.some((l) => l[0] === "ask" || l[0] === "act"), JSON.stringify(log));
    check("...the words wait in the box", (await w.webContents.executeJavaScript(`document.getElementById("input").value`)) === "open spotify and play some music");
  });
  await scenario("slash", "/batch some folder", { voiceAuto: true }, async () => {
    await new Promise((r) => setTimeout(r, 4500));
    check("a spoken slash command never runs", !log.some((l) => l[0] === "ask" || l[0] === "act"), JSON.stringify(log));
  });
  await scenario("local command", "mute", { voiceAuto: true }, async () => {
    await new Promise((r) => setTimeout(r, 4500));
    check("a command Dom does itself never runs from the name alone, even with spoken questions allowed", !log.some((l) => l[0] === "ask" || l[0] === "act"), JSON.stringify(log));
  });
  await scenario("web address", "go to https://example.com and log in", { voiceAuto: true }, async () => {
    await new Promise((r) => setTimeout(r, 4500));
    check("a spoken web address never runs", !log.some((l) => l[0] === "ask" || l[0] === "act"), JSON.stringify(log));
  });
  // 3. the person turned "answer spoken questions" on: a question is asked after 3 s (Escape cancels), actions still wait
  await scenario("answer spoken questions on", "what time is it", { voiceAuto: true }, async (_w, tr) => {
    await new Promise((r) => setTimeout(r, 1500));
    check("nothing is asked during the 3 s cancel window", !log.some((l) => l[0] === "ask"));
    await wait("ask", 6000);
    const ask = log.find((l) => l[0] === "ask");
    check("then it is asked, after about 3 s", Boolean(ask) && ask[2] === "what time is it" && ask[1] - tr[1] >= 2800, JSON.stringify(log));
    await new Promise((r) => setTimeout(r, 1500));
    check("the listener stays paused while the answer is pending", !log.some((l) => l[0] === "resume"), JSON.stringify(log));
    finishAnswer();
    await wait("resume", 6000);
    check("...and is told to resume once the answer is done", log.some((l) => l[0] === "resume"), JSON.stringify(log));
  });
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
