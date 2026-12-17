// The orange pointer: while Control screen acts, an orange ring shows where Dom is about to click or scroll, a moment
// before it does. It is a transparent window the mouse passes through (it never takes focus or clicks), made only when
// needed and destroyed a few seconds later, so nothing of it runs the rest of the time. Settings > Mascot turns it off.
// Positions are on the 0-1000 scale the plans use, across the main display (Control screen works with one monitor).
import { BrowserWindow, screen } from "electron";

export const POINTER_MS = 320; // how long the ring is seen before the click or scroll happens
const IDLE_CLOSE_MS = 4000; // the window is destroyed this long after the last use
export const fakePointer: { kind: string; x: number; y: number }[] = []; // tests: what would have been shown (no window is made)
const FAKE = process.env.COMPANION_FAKE_SCREEN === "1";

let enabled = true;
let win: BrowserWindow | null = null;
let closeTimer: NodeJS.Timeout | null = null;
let at: { x: number; y: number } | null = null;
let gen = 0; // bumped on every hide: a show that was still loading when it happened must not appear afterwards

export function setPointerEnabled(on: boolean) {
  enabled = on;
  if (!on) hidePointer(true);
}
export const pointerEnabled = () => enabled;

// orange (#FF7A00) with a white edge and a dark outer edge, so it shows on light, dark and busy pictures
const PAGE = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
#p{position:absolute;width:0;height:0;display:none}
#p svg{position:absolute;left:-36px;top:-36px;width:72px;height:72px;overflow:visible}
.ring{fill:none;stroke:#FF7A00;stroke-width:6}.edge{fill:none;stroke:#fff;stroke-width:11;opacity:.9}.dark{fill:none;stroke:#000;stroke-width:14;opacity:.25}
.dot{fill:#FF7A00;stroke:#fff;stroke-width:3}
.pulse{transform-origin:36px 36px;animation:pulse .9s ease-out infinite}
@keyframes pulse{from{transform:scale(.55);opacity:1}to{transform:scale(1.15);opacity:0}}
@media (prefers-reduced-motion:reduce){.pulse{animation:none;opacity:0}}
#arrow{display:none}
</style><div id="p" aria-hidden="true"><svg viewBox="0 0 72 72"><circle class="dark" cx="36" cy="36" r="26"/><circle class="edge" cx="36" cy="36" r="26"/><circle class="ring" cx="36" cy="36" r="26"/>
<circle class="ring pulse" cx="36" cy="36" r="26"/><circle class="dot" cx="36" cy="36" r="6"/>
<path id="arrow" d="M26 30 L36 20 L46 30 M26 46 L36 56 L46 46" fill="none" stroke="#FF7A00" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
<script>function show(x,y,k){var p=document.getElementById('p');p.style.left=x+'px';p.style.top=y+'px';p.style.display='block';document.getElementById('arrow').style.display=k==='scroll'?'block':'none'}
function hide(){document.getElementById('p').style.display='none'}</script>`;

function ensure(): BrowserWindow {
  if (win && !win.isDestroyed()) return win;
  const b = screen.getPrimaryDisplay().bounds;
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, frame: false, transparent: true, focusable: false, skipTaskbar: true,
    resizable: false, hasShadow: false, show: false, alwaysOnTop: true, webPreferences: { sandbox: true, contextIsolation: true, spellcheck: false },
  });
  win.setIgnoreMouseEvents(true); // every click and key goes to the app underneath
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; });
  void win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(PAGE));
  return win;
}

/** Show the ring at (x, y) on the 0-1000 scale and wait a moment so it is seen. Does nothing when turned off. */
export async function showPointer(x: number, y: number, kind: "click" | "scroll"): Promise<void> {
  if (!enabled || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const mine = gen;
  const moved = !at || Math.abs(at.x - x) > 8 || Math.abs(at.y - y) > 8; // the same place as the last step: no new wait
  at = { x, y };
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
  if (FAKE) { fakePointer.push({ kind, x, y }); return; }
  try {
    const w = ensure();
    if (w.webContents.isLoading()) { // loaded, failed, closed or 3 s: whichever comes first; then every listener is removed
      const ok = await new Promise<boolean>((resolve) => {
        const wc = w.webContents;
        const done = (v: boolean) => { clearTimeout(timer); wc.removeListener("did-finish-load", onLoad); wc.removeListener("did-fail-load", onFail); w.removeListener("closed", onClosed); resolve(v); };
        const onLoad = () => done(true), onFail = () => done(false), onClosed = () => done(false);
        const timer = setTimeout(() => done(false), 3000);
        wc.once("did-finish-load", onLoad); wc.once("did-fail-load", onFail); w.once("closed", onClosed);
      });
      if (!ok) return;
    }
    if (mine !== gen || w.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    const px = Math.round(Math.max(0, Math.min(1, x / 1000)) * (b.width - 1)), py = Math.round(Math.max(0, Math.min(1, y / 1000)) * (b.height - 1));
    await w.webContents.executeJavaScript(`show(${px},${py},${JSON.stringify(kind)})`);
    if (mine !== gen || w.isDestroyed()) return; // hidden or turned off while the ring was being drawn
    if (!w.isVisible()) w.showInactive();
    if (moved) await new Promise((r) => setTimeout(r, POINTER_MS));
  } catch {} // the pointer is a courtesy: never let it stop an action
}

/** Hide the ring (before the next screenshot, so it is not in the picture); the window itself goes a few seconds later. */
export function hidePointer(now = false) {
  gen++;
  at = null;
  if (FAKE || !win || win.isDestroyed()) return;
  try { void win.webContents.executeJavaScript("hide()").catch(() => {}); win.hide(); } catch {}
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = setTimeout(() => { try { win?.destroy(); } catch {} win = null; }, now ? 0 : IDLE_CLOSE_MS);
  closeTimer.unref?.();
}
