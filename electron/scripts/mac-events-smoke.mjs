// The Mac helper (remote.py -> remote_mac.py) posting REAL clicks, typing, a shortcut and a scroll into a real window,
// and the window reporting what arrived: the one thing the other Mac checks cannot show. Needs the Accessibility
// permission for the helper's Python; without it macOS drops posted events, so this says "skipped" (or fails when
// MAC_EVENTS_REQUIRED=1, which CI sets once the runner is known to grant it). Run: electron scripts/mac-events-smoke.mjs
import { BrowserWindow, app, screen, systemPreferences } from "electron";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
const here = import.meta.dirname, failures = [];
const required = process.env.MAC_EVENTS_REQUIRED === "1";
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
const finish = (code) => { console.log(failures.length ? `${failures.length} FAILED` : "all ok"); app.exit(code ?? (failures.length ? 1 : 0)); };
app.on("window-all-closed", () => {});
if (process.platform !== "darwin") { console.log("skipped: not a Mac"); app.exit(0); }

app.whenReady().then(async () => {
  try {
    const trusted = systemPreferences.isTrustedAccessibilityClient(false);
    console.log("Accessibility trusted for this app:", trusted, "| main display:", JSON.stringify(screen.getPrimaryDisplay().bounds), "scale", screen.getPrimaryDisplay().scaleFactor);
    const helper = spawn("python3", ["-I", join(here, "remote.py")], { stdio: ["pipe", "pipe", "inherit"] });
    const lines = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
    const next = async () => JSON.parse((await lines.next()).value);
    const send = async (m) => { helper.stdin.write(JSON.stringify(m) + "\n"); return next(); };
    const ready = await next();
    if (ready.error) {
      console.log((required ? "FAIL" : "skipped:"), "the helper could not start:", ready.error);
      if (required) failures.push("helper start");
      helper.kill();
      return finish();
    }
    const [W, H] = ready.size; // points
    const b = screen.getPrimaryDisplay().bounds;
    check("the helper reports the main display in points (Retina-correct)", W === b.width && H === b.height, JSON.stringify({ ready, b }));
    const win = new BrowserWindow({ x: 100, y: 100, width: 400, height: 300, show: true, frame: true, webPreferences: { sandbox: true } });
    await win.loadURL("data:text/html," + encodeURIComponent(`<body style="margin:0"><input id=i style="width:100%;height:100vh;font-size:24px;box-sizing:border-box" autofocus>
      <script>window.log=[]; const L=(t,e,x)=>window.log.push(Object.assign({t},x));
      addEventListener('mousedown',e=>L('down',e,{x:e.clientX,y:e.clientY,b:e.button}));
      addEventListener('keydown',e=>L('key',e,{k:e.key,ctrl:e.ctrlKey,meta:e.metaKey,shift:e.shiftKey}));
      addEventListener('wheel',e=>L('wheel',e,{dy:e.deltaY}),{passive:true});
      document.getElementById('i').focus();</script></body>`));
    win.show(); win.focus(); app.focus({ steal: true });
    await new Promise((r) => setTimeout(r, 1200));
    const cx = ((100 + 200) / W) * 1000, cy = ((100 + 150) / H) * 1000; // the window's middle, in the helper's 0-1000 scale
    const reply = await send({ click: [cx, cy] });
    if (reply.error) { check("click was accepted", false, JSON.stringify(reply)); return finish(); }
    await send({ type: "ab" });
    await send({ chord: ["ctrl", "Tab"] });
    await send({ scroll: [cx, cy, 3] });
    await new Promise((r) => setTimeout(r, 800));
    const log = await win.webContents.executeJavaScript("window.log");
    const typed = await win.webContents.executeJavaScript("document.getElementById('i').value");
    const click = log.find((l) => l.t === "down");
    if (!click && !trusted) {
      console.log((required ? "FAIL" : "skipped:"), "no event arrived and Accessibility is not granted: macOS drops posted events without it");
      if (required) failures.push("events need Accessibility");
      helper.kill();
      return finish();
    }
    check("a click landed in the middle of the window (within 3 points)", Boolean(click) && Math.abs(click.x - 200) <= 3 && Math.abs(click.y - 150 + 28) <= 40 && click.b === 0, JSON.stringify(log));
    check("typing arrived as the text typed", typed === "ab", JSON.stringify({ typed, log }));
    check("a shortcut arrived with Control held", log.some((l) => l.t === "key" && l.k === "Tab" && l.ctrl), JSON.stringify(log));
    const wheel = log.filter((l) => l.t === "wheel");
    check("a scroll 'down' arrived (the page's deltaY is positive: content moves up)", wheel.length > 0 && wheel.reduce((s, l) => s + l.dy, 0) > 0, JSON.stringify(wheel));
    helper.stdin.end();
    helper.kill();
  } catch (e) { check("ran without throwing", false, e.stack); }
  finish();
});
