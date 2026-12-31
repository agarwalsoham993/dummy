// "update yourself" for real, on a Dom the install script put into a THROWAWAY home folder: it asks GitHub, shows the card, runs the real
// install script and comes back as the new version by itself. The installed copy is made to look one commit old first.
//   HOME=<throwaway> CLAWD_REF=<branch to follow> node scripts/update-e2e.mjs <older commit>
// Linux: on the virtual screen. macOS: only on a hosted Mac.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const mac = process.platform === "darwin", home = homedir(), app = join(home, ".clawd", "app"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (!process.env.CI && home === execFileSync("sh", ["-c", "eval echo ~$(id -un)"]).toString().trim()) { console.log("refused: this is your real home folder; give a throwaway HOME"); process.exit(1); }
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
const version = () => { try { return readFileSync(join(app, ".version"), "utf8").trim(); } catch { return ""; } };
const older = process.argv[2].slice(0, 7), conf = mac ? join(home, "Library", "Application Support", "desktop-companion") : join(home, ".config", "desktop-companion");
mkdirSync(conf, { recursive: true });
const saved = { backend: "multi", providers: [], useNotes: false, vault: join(home, "none"), water: false, roam: false, reactClaude: false, name: "Dom" };
writeFileSync(join(conf, "companion.json"), JSON.stringify(saved));
const target = version(); writeFileSync(join(app, ".version"), older + "\n");
const port = () => { try { return readFileSync(join(conf, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { return "1"; } }; // a new one for each start: the old one stays taken for a while
const args = ["--remote-debugging-port=0"], bundle = join(home, "Applications", "Dom.app");
const env = { ...process.env, XDG_CONFIG_HOME: "", XDG_DATA_HOME: "", XDG_CACHE_HOME: "" };
let stage = null;
if (mac) spawn(join(bundle, "Contents", "MacOS", "Electron"), args, { env, detached: true, stdio: "ignore" }).unref(); // straight, not with "open": the branch to follow is in the environment
else stage = spawn("sh", [join(import.meta.dirname, "headless.sh"), "sh", "-c", '"$@"; sleep 90', "sh", join(app, "electron", "node_modules", "electron", "dist", "electron"), join(app, "electron", "dist", "companion.js"), "--ozone-platform=x11", "--no-sandbox", ...args], { env, detached: true, stdio: "ignore" }); // the screen outlives the first Dom
const js = async (expression) => {
  const p = (await fetch(`http://127.0.0.1:${port()}/json`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => [])).find((t) => t.type === "page" && t.url.includes("index.html")); if (!p) return undefined;
  const ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const d = await new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data)); ws.onclose = () => r({}); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
  ws.close(); return d.result?.result?.value;
};
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(300)) { const v = await f().catch(() => null); if (v) return v; } return null; };
const pids = () => { try { return execFileSync("pgrep", ["-f", mac ? `^${bundle}/Contents/MacOS/` : `^${app}/electron/node_modules/electron/dist/electron .*${app}/electron/dist/companion.js`]).toString().trim(); } catch { return ""; } };
try {
  check("the older Dom starts", await until(() => js("typeof input === 'object' && document.readyState === 'complete'"), 40_000)); await wait(1500);
  await js("if (form.hidden) mascot.click(); 0"); const first = pids().split("\n")[0];
  const send = (t) => js(`input.value = ${JSON.stringify(t)}; form.requestSubmit(); 0`);
  let news; // GitHub can be slow, or tired of a test machine's address: ask up to three times
  for (let i = 0; i < 3 && !/newer Dom|newest Dom/.test(news); i++) { if (i) await wait(20_000); await send("check for updates"); await wait(500); news = await until(async () => { const t = await js("!busy && bubble.innerText"); return /newer Dom|newest Dom|could not/.test(t) && t; }, 60_000); }
  check("it says a newer one is there, and what changed", news?.includes("A newer Dom is ready") && news.includes(older) && news.includes("update yourself"), String(news)); console.log("       " + String(news).replace(/\n+/g, " | "));
  const card = () => until(() => js(`!document.getElementById("act").hidden && document.getElementById("act-text").innerText`), 60_000);
  await send("update yourself"); await card(); await wait(1000); await js(`document.getElementById("act-no").click()`); await wait(1000);
  check("Deny changes nothing", (await js("bubble.innerText"))?.includes("Left as it is") && version() === older);
  await send("update yourself"); const asked = await card(); await wait(1000);
  check("the card names both versions and what will run", asked?.includes(older) && asked.includes("install script from GitHub"), String(asked));
  const t0 = Date.now(); await js(`document.getElementById("act-yes").click()`);
  const swapped = await until(async () => version() && version() !== older, 15 * 60_000);
  check("the new version is in place", swapped, version()); console.log(`       ${older} -> ${version()} in ${Math.round((Date.now() - t0) / 1000)} s (it was ${target} before the test)`);
  const back = await until(async () => pids() && pids().split("\n")[0] !== first, 90_000); check("Dom closed and opened again by itself", back, pids());
  if (!mac) {
    await until(() => js("typeof input === 'object' && document.readyState === 'complete'"), 40_000); await wait(1500);
    await js("if (form.hidden) mascot.click(); 0"); await send("check for updates");
    const now = await until(async () => { const t = await js("!busy && bubble.innerText"); return /newest Dom|could not ask/.test(t) && t; }, 30_000);
    check("and the running one says it is the newest", now?.includes(`You have the newest Dom (${version()})`), JSON.stringify([now, port(), await js("[document.readyState, form.hidden, busy, input.value, bubble.innerText].join(' / ')")]));
  }
  else if (back) {
    const p = pids().split("\n")[0], its = execFileSync("ps", ["-Eww", "-o", "command=", "-p", p]).toString(); // a Mac hands the installer's settings on to the Dom it opens
    check("it follows the branch, not the one version it was updated to", / HOME=/.test(its) && !/CLAWD_SHA=/.test(its) && its.includes("CLAWD_REF=" + process.env.CLAWD_REF), its.match(/ (?:CLAWD_\w+|HOME)=\S+/g)?.join());
  }
  const after = JSON.parse(readFileSync(join(conf, "companion.json"), "utf8"));
  check("every setting is as it was", Object.keys(saved).every((k) => JSON.stringify(after[k]) === JSON.stringify(saved[k])), JSON.stringify(after));
} catch (e) { check("ran without throwing", false, e.stack); }
if (!mac) { for (const p of pids().split("\n").filter(Boolean)) try { process.kill(Number(p)); } catch {} await wait(1500); try { process.kill(-stage.pid, "SIGTERM"); } catch {} } // on a Mac the later steps need it running
if (bad) for (const f of ["update.log", "events.jsonl"]) try { console.log(`--- ${f}\n` + readFileSync(join(home, ".cache", "claude-companion", "logs", f), "utf8").trim().split("\n").slice(-25).join("\n")); } catch {}
console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
