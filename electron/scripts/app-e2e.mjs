// The real app from end to end: main process, page and My day together, in a throwaway home folder on the virtual screen.
// Nothing is stubbed, no provider is set up, nothing leaves the computer. Run: npm run test:app   (SHOTS=<folder> also saves pictures)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.platform !== "linux") { console.log("skipped: Linux only"); process.exit(0); }
const here = import.meta.dirname, home = mkdtempSync(join(tmpdir(), "dom-app-")), data = join(home, "data"), port = 20000 + (process.pid % 20000);
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(join(home, ".config", "desktop-companion"), { recursive: true });
writeFileSync(join(home, ".config", "desktop-companion", "companion.json"), JSON.stringify({ backend: "multi", providers: [], useNotes: false, vault: join(home, "none"), water: false, roam: false, reactClaude: false }));
const app = spawn("sh", [join(here, "headless.sh"), join(here, "..", "node_modules", ".bin", "electron"), `--remote-debugging-port=${port}`, "--no-sandbox", join(here, "..", "dist", "companion.js")],
  { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: "", XDG_DATA_HOME: "", XDG_CACHE_HOME: "", COMPANION_DATA_DIR: data }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let out = ""; for (const s of [app.stdout, app.stderr]) s.on("data", (c) => (out = (out + c).slice(-6000)));
const attach = async (match) => {
  for (let i = 0; i < 80; i++) {
    const t = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((x) => x.type === "page" && x.url.includes(match));
    if (t) {
      const ws = new WebSocket(t.webSocketDebuggerUrl); let n = 0; const waiting = new Map();
      await new Promise((r, e) => { ws.onopen = r; ws.onerror = e; });
      ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); waiting.delete(d.id); };
      const send = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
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
  const say = async (text) => { await p.js(`input.value = ${JSON.stringify(text)}; form.requestSubmit()`); for (let i = 0; i < 40; i++) { await wait(100); if (!(await p.js("busy"))) break; } await wait(700); return p.js(`bubble.innerText`); };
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
  await p.js(`input.value = '/day'; form.requestSubmit()`);
  const d = await attach("dashboard.html"); await wait(900);
  const v = await d.js(`document.getElementById('p-day').innerText`);
  check("the dashboard's My day tab shows them", v.includes("essay") && v.includes("typed"), v);
  await d.shot("5-dashboard");
  const file = JSON.parse(readFileSync(join(data, "day.json"), "utf8"));
  check("all of it is in the one local file", file.deadlines.length === 1 && file.cards[0].box === 1 && file.focus === null);
  check("nothing was written into the throwaway home's real data folder", !existsSync(join(home, ".local", "share", "claude-companion", "day.json")));
} catch (e) { check("ran without throwing", false, e.stack + "\n" + out.slice(-1500)); }
try { process.kill(-app.pid, "SIGTERM"); } catch {}
await wait(1500);
try { process.kill(-app.pid, "SIGKILL"); } catch {}
rmSync(home, { recursive: true, force: true, maxRetries: 3 });
console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
