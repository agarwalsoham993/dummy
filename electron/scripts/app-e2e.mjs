// The real app from end to end: main process, page and My day together, in a throwaway home folder (Linux: on the virtual screen;
// macOS: on the real one for about half a minute, as a Mac has no virtual screen).
// Nothing is stubbed, no provider is set up, nothing leaves the computer. Run: npm run test:app   (SHOTS=<folder> also saves pictures)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mac = process.platform === "darwin";
if (process.platform === "win32") { console.log("skipped: Linux and macOS only"); process.exit(0); }
const here = import.meta.dirname, home = mkdtempSync(join(tmpdir(), "dom-app-")), data = join(home, "data"), port = 20000 + (process.pid % 20000);
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const conf = mac ? join(home, "Library", "Application Support", "desktop-companion") : join(home, ".config", "desktop-companion");
mkdirSync(conf, { recursive: true });
writeFileSync(join(conf, "companion.json"), JSON.stringify({ backend: "multi", providers: [], useNotes: false, vault: join(home, "none"), water: false, roam: false, reactClaude: false }));
const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, /* what macOS itself calls home */ XDG_CONFIG_HOME: "", XDG_DATA_HOME: "", XDG_CACHE_HOME: "", COMPANION_DATA_DIR: data, COMPANION_TEST_SHIFT: String(2 * 3600e3) };
if (!mac) { // a stand-in for GNOME's index: the real one belongs to the person at this computer, and a throwaway home does not hide it
  const bin = join(home, "bin"); mkdirSync(bin); env.PATH = bin + ":" + env.PATH;
  writeFileSync(join(bin, "tinysparql"), `#!/bin/sh\necho Results:\necho "  file://${home}/Documents/Kalman%20filter%20notes.pdf"\necho "  file://${home}/Documents/Confidential/private.pdf"\n`, { mode: 0o755 });
}
const app = spawn("sh", [join(here, "headless.sh"), join(here, "..", "node_modules", ".bin", "electron"), `--remote-debugging-port=${port}`, "--no-sandbox", join(here, "..", "dist", "companion.js")],
  { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
let out = ""; for (const s of [app.stdout, app.stderr]) s.on("data", (c) => (out = (out + c).slice(-6000)));
const attach = async (match) => {
  for (let i = 0; i < 80; i++) {
    const t = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((x) => x.type === "page" && x.url.includes(match));
    if (t) {
      const ws = new WebSocket(t.webSocketDebuggerUrl); let n = 0; const waiting = new Map();
      await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
      ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.[0](d.result); waiting.delete(d.id); };
      ws.onclose = () => { for (const [, no] of waiting.values()) no(new Error("the page went away")); waiting.clear(); };
      const send = (method, params = {}) => new Promise((r, no) => {
        const id = ++n, t = setTimeout(() => { waiting.delete(id); no(new Error(method + ": no answer in 20 s")); }, 20_000);
        waiting.set(id, [(v) => { clearTimeout(t); r(v); }, (e) => { clearTimeout(t); no(e); }]);
        if (ws.readyState !== 1) return waiting.get(id)[1](new Error("the page went away"));
        ws.send(JSON.stringify({ id, method, params }));
      });
      return { js: async (e) => { const r = await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "page error"); return r.result.value; },
        shot: async (name) => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, name + ".png"), Buffer.from((await send("Page.captureScreenshot")).data, "base64")); } };
    }
    await wait(250);
  }
  throw new Error("no window for " + match + "\n" + out);
};
try {
  const p = await attach("mascot/index.html");
  await wait(1000);
  await p.js(`document.getElementById('mascot').click()`); await wait(800);
  await p.shot("1-empty");
  check("the real panel opens with the day strip", (await p.js(`document.getElementById('day-strip').textContent`)).includes("Focus 25"));
  await p.js(`input.focus(); input.value = "/"; input.dispatchEvent(new Event("input", { bubbles: true }))`); await wait(400); await p.shot("8-menu");
  check("typing / opens the command menu", (await p.js(`document.querySelectorAll('.menu-item').length`)) === 7);
  const say = async (text) => { await p.js(`input.value = ${JSON.stringify(text)}; form.requestSubmit()`); for (let i = 0; i < 200; i++) { await wait(100); if (!(await p.js("busy"))) break; } await wait(700); return p.js(`bubble.innerText`); };
  const a = await say("essay due in 3 days");
  check("a deadline is noted by the real main process", /Noted: essay, due \w+ \d+ \w+ \d{4}/.test(a), a);
  check("a card is saved", (await say("card: What is Kp? = The proportional gain")).includes("Card saved"));
  const f = await say("focus 1 on wiring");
  check("a focus session starts and shows on the mascot", f.includes("Focusing for 1 min on wiring") && (await p.js(`document.getElementById('focus-badge').textContent`)) === "1m", f);
  await p.shot("2-focus");
  check("it stops", (await say("stop focus")).startsWith("Stopped") && (await p.js(`document.getElementById('focus-badge').hidden`)));
  const t = await say("today");
  check("the brief holds the deadline and the card", t.includes("essay") && t.includes("1 card to review"), t);
  await p.shot("3-today");
  await say("quiz me");
  check("the review opens on the saved card", (await p.js(`document.getElementById('quiz-q').textContent`)) === "What is Kp?");
  await p.js(`document.getElementById('quiz-show').click()`); await wait(200); await p.shot("4-quiz");
  await p.js(`document.getElementById('quiz-good').click()`); await wait(400);
  // Control: every way of asking for it stops at a card first; Deny leaves it off (nothing here ever approves it)
  const card = async () => { for (let i = 0; i < 60; i++) { await wait(100); const t = await p.js(`document.getElementById('act').hidden ? "" : document.getElementById('act-text').innerText`); if (t) return t; } return ""; };
  const deny = async () => { await p.js(`document.getElementById('act-no').click()`); await wait(500); return p.js(`JSON.stringify([bubble.innerText, document.getElementById('control').getAttribute('aria-pressed')])`); };
  await p.js(`document.getElementById('control').click()`);
  const c1 = await card(), d1 = await deny();
  check("the Control button asks first, says the whole screen is sent, and Deny leaves it off", c1.includes("Take control of your screen") && c1.includes("whole screen") && d1 === '["Control stays off.","false"]', JSON.stringify([c1, d1]));
  const again = spawn("sh", [join(here, "headless.sh"), join(here, "..", "node_modules", ".bin", "electron"), "--no-sandbox", join(here, "..", "dist", "companion.js"), "--control"], { env, stdio: "ignore" });
  const c2 = await card(), d2 = await deny();
  check("the shortcut's --control asks the same way", c2.includes("Take control of your screen") && d2 === '["Control stays off.","false"]', JSON.stringify([c2, d2]));
  again.kill();
  const off = await p.js(`window.companion.act("click Save").then((r) => r.error)`), off2 = await p.js(`window.companion.act("click Save https:// ").then((r) => r.error)`);
  check("with Control off the main process refuses to act on the screen, whatever the page asks", off.includes("Control is off") && off2.includes("Control is off"), JSON.stringify([off, off2]));
  // files: found by name in the throwaway home; tidy asks first, moves, and undoes
  for (const d of ["Documents", "Downloads"]) mkdirSync(join(home, d), { recursive: true }); // macOS makes them itself
  writeFileSync(join(home, "Documents", "Kalman filter notes.pdf"), "x"); writeFileSync(join(home, "Downloads", "fresh.pdf"), "x");
  const ff = await say("find the pdf about kalman");
  check("a file is found by its name and offered as a chip", ff.includes("Kalman filter notes.pdf") && ff.includes("~/Documents") && (await p.js(`document.getElementById('files').innerText`)).includes("Kalman"), ff);
  await p.shot("6-find");
  const tidy = async (button) => { await p.js(`input.value = 'tidy my downloads'; form.requestSubmit()`); await wait(900); const text = await p.js(`document.getElementById('act-text').innerText`); await p.shot("7-tidy"); await p.js(`document.getElementById('${button}').click()`); await wait(900); return [text, await p.js(`bubble.innerText`)]; };
  const no = await tidy("act-no");
  check("tidy shows what it would do first; No moves nothing", no[0].includes("Documents: 1") && no[1].includes("Left as it is") && existsSync(join(home, "Downloads", "fresh.pdf")), JSON.stringify(no));
  const yes = await tidy("act-yes");
  check("Yes moves it, and undo tidy puts it back", yes[1].includes("Moved 1 file") && existsSync(join(home, "Downloads", "Documents", "fresh.pdf")) && (await say("undo tidy")).includes("Put 1 file back") && existsSync(join(home, "Downloads", "fresh.pdf")), JSON.stringify(yes));
  // inside documents, the calendar file, the week, the self-check: through the real main process
  if (!mac) {
    mkdirSync(join(home, "Documents", "Confidential")); writeFileSync(join(home, "Documents", "Confidential", "private.pdf"), "x");
    const ins = await say("find the pdf that mentions Riccati"), chips = await p.js(`document.getElementById('files').innerText`);
    check("a document is found by its text, a Confidential one is not shown", ins.includes("Kalman filter notes.pdf") && chips.includes("Kalman") && !(ins + chips).includes("private"), ins + chips);
  }
  const ics = await say("export my deadlines"), icsFile = join(home, "Downloads", "dom-deadlines.ics");
  check("deadlines are saved as a calendar file and offered as a chip", ics.startsWith("1 deadline saved") && existsSync(icsFile) && readFileSync(icsFile, "utf8").includes("SUMMARY:Due: essay") && (await p.js(`document.getElementById('files').innerText`)).includes("dom-deadlines.ics"), ics);
  // a calendar file in: a card first, then it is in My day (and out again, so the counts below stay)
  writeFileSync(join(home, "Downloads", "moodle.ics"), "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1@m\r\nSUMMARY:Robotics lab is due\r\nDTSTART:20990112T182900Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
  await p.js(`input.value = 'import my calendar'; form.requestSubmit()`);
  const ic = await card(); await wait(900); await p.shot("10-import"); /* Approve is locked for a moment against a stray click */ await p.js(`document.getElementById('act-yes').click()`); await wait(900);
  check("a calendar file is shown first, and imported after Approve", ic.includes("Robotics lab") && (await p.js(`bubble.innerText`)).includes("1 deadline from moodle.ics") && (await say("what's due")).includes("Robotics lab"), ic);
  await say("done with robotics lab");
  const upd = await say("check for updates"), ask = await p.js(`document.getElementById('act').hidden`);
  check("the update check answers in words, and a copy that was not installed never offers to replace itself", /newest Dom|could not ask GitHub/.test(upd) && !upd.includes("update yourself") && ask, upd);
  const week = await say("how was my week?");
  check("the week in review counts the card and names what is due", week.includes("1 review") && week.includes("essay"), week);
  const self = await say("check yourself"); await p.shot("9-check");
  check("the self-check runs, names the missing provider and gives the version", self.includes("No AI provider is set up") && /Python, which runs Dom.s brain/.test(self) && self.includes("Electron "), self);
  // watch: a real program of this user, found through the real ps, and noticed when it ends
  const job = join(home, "dom-e2e-job.sh"); writeFileSync(job, "#!/bin/sh\nsleep 6\n", { mode: 0o755 });
  const child = spawn(job, [], { stdio: "ignore" }); await wait(300);
  const wt = await say("tell me when dom-e2e-job.sh finishes");
  check("a running program is watched", wt.includes("Watching dom-e2e-job.sh"), wt);
  for (let i = 0; i < 90 && (await say("what are you watching")).includes("dom-e2e-job"); i++) await wait(500);
  check("...and its end is noticed", (await p.js(`bubble.innerText`)).includes("not watching anything"));
  child.kill();
  await p.js(`input.value = '/day'; form.requestSubmit()`);
  const d = await attach("dashboard.html");
  let v = "";
  const t0 = Date.now();
  while (Date.now() - t0 < 15_000 && !(v.includes("essay") && v.includes("typed"))) { await wait(250); v = await d.js(`document.getElementById('p-day')?.innerText ?? ""`); }
  check("the dashboard's My day tab shows them", v.includes("essay") && v.includes("typed"), JSON.stringify([v, await d.js(`[location.href, document.readyState, document.visibilityState, document.getElementById('p-day')?.hidden, document.getElementById('p-day')?.textContent.slice(0, 300), typeof window.dash]`)]));
  console.log(`       (the dashboard was ready after ${Date.now() - t0} ms)`);
  await d.shot("5-dashboard");
  const file = JSON.parse(readFileSync(join(data, "day.json"), "utf8"));
  check("all of it is in the one local file", file.deadlines.filter((x) => !x.done).length === 1 && file.cards[0].box === 1 && file.focus === null);
  check("nothing was written into the throwaway home's real data folder", !existsSync(join(home, ".local", "share", "claude-companion", "day.json")));
} catch (e) { check("ran without throwing", false, e.stack + "\n" + out.slice(-1500)); }
try { process.kill(-app.pid, "SIGTERM"); } catch {}
await wait(1500);
try { process.kill(-app.pid, "SIGKILL"); } catch {}
rmSync(home, { recursive: true, force: true, maxRetries: 3 });
console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
