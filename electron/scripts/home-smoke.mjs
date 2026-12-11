// The home panel (what opening the app shows): the switch, start-at-login and the buttons, against a stand-in bridge.
// Run: electron scripts/home-smoke.mjs   (set SHOT=path.png to also save a picture)
import { BrowserWindow, app } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, useContentSize: true, width: 340, height: 400, webPreferences: { preload: join(here, "home-smoke-preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "home.html"));
  const js = (code) => w.webContents.executeJavaScript(code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(300);
  const sw = () => js(`document.getElementById('power').getAttribute('aria-checked')`);
  check("it shows On with the state line", (await sw()) === "true" && /ready/.test(await js(`document.getElementById('state').textContent`)));
  await js(`document.getElementById('power').click()`);
  await wait(200);
  check("the switch puts Clawd to sleep and the panel follows the pushed state", (await sw()) === "false" && /asleep/.test(await js(`document.getElementById('state').textContent`)) && (await js(`document.getElementById('chat').disabled`)));
  await js(`document.getElementById('autostart').click()`);
  await wait(200);
  check("start at login is sent", JSON.stringify((await js(`window.__calls()`)).at(-1)) === '["autostart",true]');
  await js(`document.getElementById('power').click(); document.getElementById('settings').click(); document.getElementById('quit').click()`);
  await wait(200);
  check("on, settings and quit are sent", JSON.stringify(await js(`window.__calls().slice(-3)`)) === '[["power",true],["go","settings"],["go","quit"]]');
  check("the switch is a labelled button a keyboard can use", await js(`(() => { const b = document.getElementById('power'); return b.tagName === 'BUTTON' && b.getAttribute('role') === 'switch' && !!b.getAttribute('aria-label'); })()`));
  await wait(400);
  if (process.env.SHOT) writeFileSync(process.env.SHOT, (await w.webContents.capturePage()).toPNG());
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
