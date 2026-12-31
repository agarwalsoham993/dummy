// The microphone and the wake name through the REAL default input of a Mac, with the whole app running: speech is played into a
// virtual audio cable (BlackHole) that is both the default speaker and the default microphone, so Dom hears it as it would a person.
//   1. control: what is played really arrives at the microphone (else nothing below means anything)
//   2. the name is heard and Dom starts listening for the request; nothing is sent or run
//   3. the same sound with the guard on (the default): another program on this computer plays it, like a video or a call, so it is ignored
//   4. still with the guard on: the name reaches the microphone while no other program plays anything, as from a person: Dom listens
//      (Dom's own page makes that sound here, which the guard knows is Dom)
// Only on a throwaway Mac (CI): it needs the cable as default device. Run: node scripts/mac-mic-e2e.mjs   (after npm run build)
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
if (process.platform !== "darwin" || !process.env.CI) { console.log("skipped: only for a hosted Mac"); process.exit(0); }
const here = import.meta.dirname, NAME = "computer", wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const speech = join(tmpdir(), "video.aiff"); // like a video: it says the name and goes on talking
execFileSync("say", ["-o", speech, `hey ${NAME}. ${NAME}. What is the capital of France? And welcome back to the channel, today we look at three things you should know.`]);

async function run(strict) {
  const home = mkdtempSync(join(tmpdir(), "dom-mic-")), data = join(home, "data"), conf = join(home, "Library", "Application Support", "desktop-companion"), port = 20000 + Math.floor(Math.random() * 20000);
  mkdirSync(conf, { recursive: true }); mkdirSync(join(home, ".local", "share", "claude-companion"), { recursive: true });
  symlinkSync(join(homedir(), ".local", "share", "claude-companion", "listen"), join(home, ".local", "share", "claude-companion", "listen"));
  writeFileSync(join(conf, "companion.json"), JSON.stringify({ backend: "multi", providers: [], useNotes: false, vault: join(home, "none"), water: false, roam: false, reactClaude: false, wake: true, wakeNames: NAME, wakeStrict: strict }));
  const app = spawn(join(here, "..", "node_modules", ".bin", "electron"), [`--remote-debugging-port=${port}`, join(here, "..", "dist", "companion.js")],
    { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home, COMPANION_DATA_DIR: data }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = ""; for (const s of [app.stdout, app.stderr]) s.on("data", (c) => (out = (out + c).slice(-4000)));
  const pages = async () => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).filter((t) => t.type === "page");
  const js = async (match, expression) => {
    const p = (await pages()).find((t) => t.url.includes(match)); if (!p) return undefined;
    const ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
    const d = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
    ws.close(); return d.result?.result?.value;
  };
  const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) { const v = await f(); if (v) return v; } return null; };
  const logs = () => { const all = []; const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (/log/i.test(p)) all.push(readFileSync(p, "utf8")); } }; try { walk(data); } catch {} return all.join("\n"); };
  try {
    check(`Dom starts and opens the real microphone (guard ${strict ? "on" : "off"})`, await until(async () => (await pages()).some((p) => p.url.includes("tap.html")), 60_000), out);
    await wait(2500);
    if (!strict) {
      const level = js("index.html", `(async () => { const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); const c = new AudioContext(), a = c.createAnalyser(); c.createMediaStreamSource(s).connect(a);
        const b = new Float32Array(a.fftSize); let peak = 0; for (let i = 0; i < 40; i++) { a.getFloatTimeDomainData(b); for (const v of b) peak = Math.max(peak, Math.abs(v)); await new Promise((r) => setTimeout(r, 50)); }
        const label = s.getAudioTracks()[0].label; s.getTracks().forEach((t) => t.stop()); await c.close(); return JSON.stringify({ label, peak }); })()`);
      const tone = spawn("afplay", ["/System/Library/Sounds/Submarine.aiff"], { stdio: "ignore" });
      const got = JSON.parse((await level) ?? "{}"); tone.kill();
      check("control: what is played arrives at the default microphone", got.peak > 0.01, JSON.stringify(got)); console.log("       " + JSON.stringify(got));
      await wait(3000);
    }
    const { soundPlaying } = await import("../dist/companion-voice-guard.js");
    const audio = () => execFileSync("pmset", ["-g", "assertions"]).toString().split(/^(?=\s*pid \d+)/m).filter((l) => /coreaudiod/.test(l)).map((l) => l.replace(/\s+/g, " ").slice(0, 260)).join(" || ") || "(no audio entry)";
    const own = () => execFileSync("pgrep", ["-g", String(app.pid)]).toString().trim().split("\n").map(Number);
    console.log("       listening only:", audio());
    check("listening on the microphone does not itself count as playing sound", (await soundPlaying(own())) === false, "it does");
    const video = spawn("afplay", [speech], { stdio: "ignore" });
    setTimeout(() => console.log("       listening while sound plays:", audio()), 1000);
    if (strict) {
      const seen = await until(() => /wake-ignored/.test(logs()) && logs(), 15_000);
      const row = seen?.split("\n").find((l) => l.includes("wake-ignored")) ?? "";
      check("the name said by sound this computer plays is heard, and ignored because of that", /playing/.test(row), row || logs().slice(-1500));
      check("...the chat stays shut and no recording starts", (await js("index.html", `form.hidden && !document.getElementById("mic").classList.contains("live")`)) === true);
      video.kill(); await wait(4000);
      // a hand on the mouse, or a Mac nobody has touched for 5 minutes ignores the name too
      execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import remote_mac as m; mac, why = m.connect(); assert mac, why; mac._mouse(5, m.CGPoint(300, 300)); mac._mouse(5, m.CGPoint(320, 310))", here]);
      const wav = join(tmpdir(), "person.wav"); execFileSync("say", ["-o", wav, "--data-format=LEI16@22050", `hey ${NAME}. ${NAME}.`]);
      await js("index.html", `(async () => { const c = new AudioContext(), s = c.createBufferSource(); s.buffer = await c.decodeAudioData(Uint8Array.from(atob("${readFileSync(wav).toString("base64")}"), (x) => x.charCodeAt(0)).buffer); s.connect(c.destination); s.start(); })()`);
      check("with the guard on, the name with no other program playing makes Dom listen", await until(() => js("index.html", `!form.hidden && document.getElementById("mic").classList.contains("live")`), 15_000), logs().slice(-1500));
    } else {
      check("the name is heard through the real microphone, and Dom listens for the request", await until(() => js("index.html", `!form.hidden && document.getElementById("mic").classList.contains("live")`), 15_000), logs().slice(-1500) + out);
      await until(() => js("index.html", `!document.getElementById("mic").classList.contains("live")`), 25_000);
      await wait(1500);
      console.log("       then:", await js("index.html", "bubble.innerText"));
      check("nothing was asked or run from what it heard", !/"(?:ask|act|local)"/.test(logs()), logs().slice(-1500));
    }
    video.kill();
  } finally { try { process.kill(-app.pid, "SIGTERM"); } catch {} await wait(2500); }
}
for (const strict of [false, true]) await run(strict).catch((e) => check("the run finished", false, String(e?.stack ?? e)));
console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
