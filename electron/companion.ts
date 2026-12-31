// Floating mascot + tray + setup. Talks only to pii/brain.py, which does the redaction and the sandboxing.
import { OS, PY, accessPlan, features, listenerHow, shortcutsText, type Access } from "./platform.js";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, nativeTheme, powerMonitor, globalShortcut, screen, shell, systemPreferences, desktopCapturer, Tray, type NativeImage } from "electron";
import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { watchClaude } from "./claude-watch.js";
import { CACHE_DIR, CHATS_DIR, FEEDBACK_DIR, LOGS_DIR, log as writeLog, newRid, recentEvents } from "./companion-log.js";
import { cleanNames, listenHooks, listenInstalled, listenState, resumeListening, startListening, stopListening, usableNames, calibrate } from "./companion-listen.js";
import { effectiveActivity, onBattery } from "./companion-power.js";
import { shrinkImage } from "./companion-image.js";
import { aggregate, advice, spendState, parseEvents, chatMarkdown, chatRow, walkSize, safeChatId } from "./companion-dashboard.js";
import { describeLocal, parseLocal, runLocal } from "./companion-local.js";
import { listGrants, revoke } from "./companion-grants.js";
import { allowedFolder, startBatch, BATCH_TASKS, type BatchTask } from "./companion-batch.js";
import { doTidy, downloadsDir, findFiles, parseFind, parseTidy, planTidy, sayPlan, undoTidy } from "./companion-files.js";
import { findInside, hasIndex, parseInside } from "./companion-inside.js";
import { isCheck, sayCheck, type Line } from "./companion-check.js";
import { installLine, lookForUpdate, parseUpdate, sayNews, updateCommand } from "./companion-update.js";
import { parsePs, parseWatch, watcher } from "./companion-watch.js";
import { dayEngine } from "./companion-day-run.js";
import { dayFile, parseDay, recentFiles, sayWhen } from "./companion-day.js";
import { soundPlaying, wakeVerdict } from "./companion-voice-guard.js";
import { setPointerEnabled } from "./companion-pointer.js";
import { abortAct, act, askApproval, askScreen, controlCard, registerAct, screenModeOn, setPermission, setScreenMode, urlIn } from "./companion-act.js";
import {
  addKey, fetchModels, hasSecret, isFirstRun, keyringOk, listKeys, loadSettings, readKey, readSecret, removeKey, renameKey, saveSecret,
  saveSettings, TEXT_SCALE, updateKey, type Backend, type Settings,
  cleanProviders, hasProviderKey, readProviderKey, saveProviderKey,
} from "./companion-settings.js";

const assets = join(import.meta.dirname, "..", "mascot");
const brain = join(import.meta.dirname, "..", "..", "pii", "brain.py");
const screenshotScript = join(import.meta.dirname, "..", "scripts", "screenshot.py");
const CLOSED = { width: 132, height: 124 }; // first paint only: the page then sizes the window to what it draws
const PROVIDER_LABELS: Record<string, string> = { agy: "agy (Gemini CLI)", claude: "Claude Code", codex: "Codex", gemini: "Gemini API", openrouter: "OpenRouter", cohere: "Cohere", ollama: "Ollama (this computer)" };
const BACKEND_NAMES: Record<Backend, string> = { agy: "agy", claude: "Claude Code", "gemini-api": "Gemini API", multi: "Several providers" };

app.setName("desktop-companion");
// Measured idle: GPU process 84-105 wakeups/s and ~4% CPU; software compositing has none for this tiny
// window (total wakeups 154/s -> 42/s, CPU 9.5% -> 4.4%). Also the setting Electron documents for
// transparent windows on Linux.
app.commandLine.appendSwitch("disable-gpu");

let settings: Settings = loadSettings();
setPermission(settings.permission);
setPointerEnabled(settings.pointer !== false);
let win: BrowserWindow | null = null;
let batch: ReturnType<typeof startBatch> | null = null; // the folder run in progress, if any
let batchStarting = false; // a /batch is choosing its folders (or running): see the handler
let setupWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let on = true;
let quitting = false;
let busy = false;
let asleep = false; // the mascot's own sleep state, reported by the page
let stopWatch: (() => void) | null = null;
// files from the last answer; the page only ever sends an index into this list, never a path
let files: { path: string; icon: NativeImage }[] = [];
let shotMime = "image/png";
let shot: string | null = null; // the screenshot waiting to go with the next question (base64 PNG)
let lastAnswer = "";
let chatId: string | null = null; // the conversation the next question continues (brain.py keeps it on disk)
let resetAfterAnswer = false; // "Delete all chats" came while a question was running
let chatGen = 0; // bumped whenever the selected chat changes: a slower reply can then never undo a newer choice
const CHAT_ID = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
function newChat() {
  chatGen++;
  chatId = null;
}
let speaker: ReturnType<typeof spawn> | null = null;

function vaultReal() {
  try {
    return realpathSync(settings.vault);
  } catch {
    return settings.vault;
  }
}

// ---------- windows ----------

// keep a rectangle inside the work area of the display it is (mostly) on
function clampToScreen(r: Electron.Rectangle): Electron.Rectangle {
  const wa = screen.getDisplayMatching(r).workArea;
  const width = Math.min(r.width, wa.width), height = Math.min(r.height, wa.height);
  return {
    width, height,
    x: Math.round(Math.min(Math.max(r.x, wa.x), wa.x + wa.width - width)),
    y: Math.round(Math.min(Math.max(r.y, wa.y), wa.y + wa.height - height)),
  };
}

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const size = CLOSED;
  const start = clampToScreen(settings.pos
    ? { ...size, ...settings.pos }
    : { ...size, x: workArea.x + workArea.width - size.width - 16, y: workArea.y + workArea.height - size.height - 16 });
  panelOpen = false;
  win = new BrowserWindow({
    ...start,
    frame: false,
    transparent: true,
    resizable: true, // Linux refuses setBounds on fixed windows
    skipTaskbar: true,
    icon: join(assets, "dom-icon.png"),
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: join(assets, "preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.loadFile(join(assets, "index.html"));
  win.once("ready-to-show", () => on && win?.showInactive());
  win.webContents.on("did-finish-load", () => {
    sendAnchor();
    sendPrefs();
  });
  win.on("move", onMoved);
  win.on("show", () => {
    // else it stays on its first workspace; GNOME ignores it before the window is shown. macOS: over full-screen apps too, and without
    // the skip this call would put Dom's icon back in the Dock
    win?.setVisibleOnAllWorkspaces(true, OS === "darwin" ? { visibleOnFullScreen: true, skipTransformProcessType: true } : undefined);
    updatePolling();
  });
  win.on("hide", updatePolling);
  win.on("closed", () => {
    win = null;
    shot = null; // the new page starts without the attachment chip: a pending screenshot must not travel unseen
    stopWalk();
    stopDrag(); // the page can be gone mid-drag (Sleep, a crash): the next drag must start clean
    updatePolling();
  });
  asleep = false; // a new page starts awake
}

// The dashboard is its own window, created only when asked for and destroyed when closed: nothing of it runs otherwise.
let dashWin: BrowserWindow | null = null;
function openDashboard(tab = "usage") {
  if (dashWin) { dashWin.focus(); dashWin.webContents.send("dash-tab", tab); return; }
  dashWin = new BrowserWindow({
    icon: join(assets, "dom-icon.png"), width: 1000, height: 780, title: "Dom dashboard", autoHideMenuBar: true,
    webPreferences: { preload: join(assets, "dashboard-preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  dashWin.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  dashWin.webContents.on("will-navigate", (event) => event.preventDefault());
  dashWin.loadFile(join(assets, "dashboard.html"), { query: { tab } });
  dashWin.on("closed", () => { dashWin = null; });
}

function openSetup() {
  if (setupWin) return setupWin.focus();
  setupWin = new BrowserWindow({
    icon: join(assets, "dom-icon.png"),
    width: 560,
    height: 720,
    title: "Dom settings",
    autoHideMenuBar: true,
    webPreferences: { preload: join(assets, "setup-preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  setupWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url); // help links open in the browser
    return { action: "deny" };
  });
  setupWin.webContents.on("will-navigate", (event) => event.preventDefault());
  setupWin.loadFile(join(assets, "setup.html"));
  setupWin.on("closed", () => {
    setupWin = null;
    // first run: the mascot appears once setup is closed (not when disconnected, and not while quitting:
    // Quit closes this window too, and restarting here used to cancel the quit)
    if (!win && on && !quitting) startCompanion();
  });
}

// ---------- size and place: a transparent window still swallows clicks, so it is never bigger than what is drawn ----------
// The page measures what it draws and asks for exactly that. The mascot's own corner stays put: the window grows away
// from the nearest screen edges (up and left from the bottom-right, down and right from the top-left, and so on).
let panelOpen = false; // anything besides the mascot on screen (input, reminder, approval card)
let anchor = { h: "right", v: "bottom" };

function computeAnchor() {
  if (!win) return;
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  anchor = {
    h: b.x + b.width / 2 < wa.x + wa.width / 2 ? "left" : "right",
    v: b.y + b.height / 2 < wa.y + wa.height / 2 ? "top" : "bottom",
  };
}
function sendAnchor() {
  computeAnchor();
  // the work area's height too: the panel never grows taller than the screen (its text areas shrink first)
  const avail = win ? screen.getDisplayMatching(win.getBounds()).workArea.height : 0;
  win?.webContents.send("anchor", anchor.h, anchor.v, avail);
}
// what the page needs to know: how lively to be, whether control-screen mode is on
// ---------- battery: calmer while unplugged (checked once a minute) ----------
let unplugged = false;
const saving = () => settings.batterySaver && unplugged;
setInterval(() => {
  const now = onBatteryNow();
  if (now === unplugged) return;
  unplugged = now;
  writeLog("main", "power", { battery: now, saver: settings.batterySaver });
  sendPrefs();
}, 60_000).unref();
unplugged = onBatteryNow();

function sendPrefs() {
  win?.webContents.send("prefs", { activity: effectiveActivity(settings.activity, saving()), battery: saving(), climb: settings.roam, screen: screenModeOn(), permission: settings.permission,
    textScale: TEXT_SCALE[settings.textSize] ?? 1, voiceAuto: settings.voiceAuto, focus: day.focus(), listening: listenState() === "listening", name: settings.name, screenControl: features().screenControl }); // the ear mark: only while the microphone is open for the name
}

function fit(width: number, height: number, open: boolean, form: boolean) {
  if (!win) return;
  if (open) stopWalk();
  if (!panelOpen && open) {
    sendAnchor(); // the side is chosen when the panel opens, never while it is open
    closedBounds = win.getBounds();
  }
  // closing: back exactly where the mascot was, even if the open panel had to be pushed in from a screen edge
  const b = !open && panelOpen && closedBounds ? closedBounds : win.getBounds();
  if (!open) closedBounds = null;
  const wasForm = formOpen;
  panelOpen = open;
  formOpen = form;
  if (form && !wasForm) send({ warm: true }); // start the model while the question is being typed
  const w = Math.ceil(width), h = Math.ceil(height);
  const cur = win.getBounds();
  const next = clampToScreen({
    width: w, height: h,
    x: anchor.h === "right" ? b.x + b.width - w : b.x,
    y: anchor.v === "bottom" ? b.y + b.height - h : b.y,
  });
  if (next.x === cur.x && next.y === cur.y && next.width === cur.width && next.height === cur.height) return;
  ownMoveUntil = Date.now() + 500;
  win.setBounds(next);
}
let closedBounds: Electron.Rectangle | null = null; // the mascot-only window, kept while the panel is open
let ownMoveUntil = 0; // moves before this come from setBounds, not from the user dragging
let formOpen = false;

// remember where the mascot was left; the side it faces follows it (only while closed: never flip an open panel)
let moveTimer: NodeJS.Timeout | null = null;
function onMoved() {
  if (panelOpen && Date.now() > ownMoveUntil) closedBounds = null; // dragged while open: close where it now is
  if (moveTimer) clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!win || panelOpen || walkTimer) return;
    sendAnchor();
    const { x, y } = win.getBounds();
    if (settings.pos?.x !== x || settings.pos?.y !== y) {
      settings = { ...settings, pos: { x, y } };
      saveSettings(settings);
    }
  }, 400);
}

// ---------- walking: the window slides along the screen while the page plays the walk ----------
let walkTimer: NodeJS.Timeout | null = null;
const WALK_SPEED = 70; // px per second: an easy stroll

let dragTimer: NodeJS.Timeout | null = null;
function stopDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
}
let walkHome: { x: number; y: number } | null = null; // where a climb started: an interrupted climb goes back there
function stopWalk() {
  if (walkTimer) clearInterval(walkTimer);
  walkTimer = null;
  if (walkHome && win) win.setPosition(walkHome.x, walkHome.y);
  walkHome = null;
}

// a walk is a list of legs; each slides the window with ease-in-out, pauses included (dx = dy = 0)
function runWalk(start: { x: number; y: number }, legs: { dx: number; dy: number; ms: number }[]) {
  let i = 0, t0 = Date.now(), from = { ...start };
  walkTimer = setInterval(() => {
    if (!win) return stopWalk();
    const leg = legs[i]!;
    const t = Math.min(1, (Date.now() - t0) / leg.ms);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // no lurch at start or stop
    if (leg.dx || leg.dy) win.setPosition(Math.round(from.x + leg.dx * e), Math.round(from.y + leg.dy * e));
    if (t < 1) return;
    from = { x: from.x + leg.dx, y: from.y + leg.dy };
    t0 = Date.now();
    if (++i >= legs.length) {
      walkHome = null; // finished where it started
      stopWalk();
      onMoved();
    }
  }, 50); // 20 moves a second: smooth enough at walking pace, and each move costs XWayland a round trip
}

function stroll() {
  if (!win || walkTimer || !settings.roam || day.focus()) return null; // during a focus session it sits still
  const b = win.getBounds();
  if (panelOpen) return null; // the input or a card is open
  const wa = screen.getDisplayMatching(b).workArea;
  const minX = wa.x, maxX = wa.x + wa.width - b.width;
  // at a side edge: sometimes climb the wall, look around up there, and come back down
  const wall = b.x <= minX + 2 ? "left" : b.x >= maxX - 2 ? "right" : null;
  const room = b.y - wa.y - 20;
  if (wall && room > 120 && Math.random() < 0.75) {
    const rise = Math.round(120 + Math.random() * Math.min(room - 120, 280));
    const up = (rise / (WALK_SPEED * 0.85)) * 1000, hang = 1800; // climbing is a bit slower than walking
    runWalk(b, [{ dx: 0, dy: -rise, ms: up }, { dx: 0, dy: 0, ms: hang }, { dx: 0, dy: rise, ms: up }]);
    walkHome = { x: b.x, y: b.y };
    return { climb: wall, up, hang, down: up, ms: up * 2 + hang };
  }
  const edge = Math.random() < 0.55; // often off to a screen edge, to play or climb there
  const target = edge ? (Math.random() < 0.5 ? minX : maxX) : Math.round(minX + Math.random() * (maxX - minX));
  const dist = target - b.x;
  if (Math.abs(dist) < 40) return null;
  const ms = (Math.abs(dist) / WALK_SPEED) * 1000;
  runWalk(b, [{ dx: dist, dy: 0, ms }]);
  return { dir: dist < 0 ? "left" : "right", ms, edge };
}

// ---------- drink-water reminder ----------
const WATER_EVERY = 60 * 60 * 1000;
let waterTimer: NodeJS.Timeout | null = null;

function scheduleWater(ms = WATER_EVERY) {
  if (waterTimer) clearTimeout(waterTimer);
  waterTimer = settings.water && on
    ? setTimeout(() => {
        if (!day.focus()) win?.webContents.send("remind", "water");
        scheduleWater(); // the next one comes an hour later even if this one is ignored
      }, ms)
    : null;
}

// ---------- My day (companion-day.ts, companion-day-run.ts): deadlines, focus sessions, flashcards; one local file ----------
const sh = (cmd: string, args: string[]) => new Promise<string>((resolve, reject) => execFile(cmd, args, { timeout: 5000, maxBuffer: 8e6 }, (e, out) => (e ? reject(e) : resolve(String(out)))));
const myDownloads = () => { let d = ""; try { d = app.getPath("downloads"); } catch {} return downloadsDir(d, homedir()); }; // without a desktop config the system names the HOME folder itself
const day = dayEngine({
  os: OS,
  run: sh,
  notify: (title, body) => { new Notification({ title, body }).show(); win?.webContents.send("command", "cheer"); },
  downloads: myDownloads,
  approve: async (text) => (await askApproval(win, text)) !== "no",
  changed: () => { sendPrefs(); buildMenu(); dashWin?.webContents.send("dash-day"); },
  ask: (prompt) => request({ question: prompt, ephemeral: true, rid: (lastRid = newRid()) }) as Promise<{ answer?: string; error?: string }>,
  extra: () => { // "where was I": the last chat's first words (kept with placeholders) and file names from GNOME's own recent list
    let files: string[] = [], chat = "";
    try { files = recentFiles(readFileSync(join(homedir(), ".local", "share", "recently-used.xbel"), "utf8")); } catch {}
    try {
      const newest = readdirSync(CHATS_DIR).filter((f) => f.endsWith(".json")).map((f) => ({ f, t: statSync(join(CHATS_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
      if (newest) chat = chatRow(newest.f.slice(0, -5), JSON.parse(readFileSync(join(CHATS_DIR, newest.f), "utf8")), newest.t)?.title?.slice(0, 80) ?? "";
    } catch {}
    return { files, chat };
  },
});

// ---------- watching a program, a download or a page (companion-watch.ts): a timer runs only while something is watched ----------
const watch = watcher({
  procs: async () => {
    if (OS === "win32") { // names only: Windows has no short command for the arguments and the running time
      const out = await sh("tasklist", ["/fi", `USERNAME eq ${userInfo().username}`, "/fo", "csv", "/nh"]);
      return [...out.matchAll(/^"([^"]+)","(\d+)"/gm)].map((m) => ({ pid: Number(m[2]), name: m[1]!, args: m[1]!, secs: 0 }));
    }
    return parsePs(await sh("ps", ["-ww", "-u", String(process.getuid?.() ?? 0), "-o", "pid=,etime=,comm=,args="])); // your own programs only
  },
  downloads: async () => readdirSync(myDownloads()),
  page: async (url) => {
    const signal = AbortSignal.timeout(20_000); // for the whole visit
    let r: Response, at = url;
    for (let hop = 0; ; hop++) { // each address is checked before it is asked, so nothing is ever sent without https
      if (!at.startsWith("https:")) throw new Error("it leads to an address without https");
      r = await fetch(at, { signal, redirect: "manual", headers: { Accept: "text/html,text/plain" } });
      const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!to) break;
      if (hop >= 5) throw new Error("it keeps redirecting");
      at = new URL(to, at).href;
    }
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (!/text|html|json/.test(r.headers.get("content-type") ?? "text")) throw new Error("it is not a text page");
    let text = "";
    const dec = new TextDecoder();
    for await (const c of r.body ?? []) { text += dec.decode(c as Uint8Array, { stream: true }); if (text.length > 3_000_000) break; } // never more than 3 MB
    return text;
  },
  notify: (title, body, url) => {
    const n = new Notification({ title, body });
    if (url) n.on("click", () => void shell.openExternal(url));
    n.show();
    win?.webContents.send("command", "cheer");
  },
});

// ---------- eyes follow the cursor: polled only while the mascot is visible and awake ----------

let lastLook = "";
let poll: NodeJS.Timeout | null = null;
let lastCursor = "";
let still = 0; // checks in a row without the cursor moving
// returns whether the cursor moved at all
function followCursor(): boolean {
  if (!win) return false;
  const cursor = screen.getCursorScreenPoint();
  const moved = `${cursor.x},${cursor.y}` !== lastCursor;
  lastCursor = `${cursor.x},${cursor.y}`;
  const b = win.getBounds();
  // in steps of 8 px, so small mouse moves send nothing; the page turns it into an eye direction
  const dx = Math.round((cursor.x - b.x) / 8) * 8, dy = Math.round((cursor.y - b.y) / 8) * 8;
  const look = `${dx},${dy}`;
  if (look !== lastLook) win.webContents.send("look", dx, dy);
  lastLook = look;
  return moved;
}
// awake and the cursor moving: 8 checks a second for the eyes; a still cursor is checked less and less often (down to
// about once a second), which the eyes cannot show; asleep: one every 2 s, only to notice you are back
let pollEvery = 0;
function pollDelay() {
  if (asleep) return 2000;
  return saving() ? (still > 40 ? 1500 : still > 8 ? 800 : 300) : still > 40 ? 800 : still > 8 ? 300 : 125;
}
function pollTick() {
  poll = null;
  if (!pollEvery) return;
  still = followCursor() ? 0 : still + 1;
  poll = setTimeout(pollTick, pollDelay());
}
function updatePolling() {
  const every = !win?.isVisible() ? 0 : asleep ? 2000 : 125;
  if (every === pollEvery) return;
  if (poll) clearTimeout(poll);
  poll = null;
  pollEvery = every;
  still = 0;
  if (every) poll = setTimeout(pollTick, every);
}

// ---------- brain process ----------
// One brain process while the companion is on. It starts the model only when needed (input opened or a
// question) and stops it after 10 idle minutes. Messages are JSON lines on stdin, never argv.

let brainProc: ChildProcessWithoutNullStreams | null = null;
let pending: ((reply: unknown) => void) | null = null;

// ---------- usage dial: the brain counts requests per model and Pacific day in usage.json (no text in it) ----------
function nextPacificMidnight(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour12: false, hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(now).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  return now + (86400 - ((p.hour! % 24) * 3600 + p.minute! * 60 + p.second!)) * 1000; // only the hour can read 24 (midnight) // an hour off on the two days a year the clocks change
}

function readUsage() {
  type Counts = { n: number; in: number; out: number };
  let file: { counts?: Record<string, Counts>; limits?: Record<string, { day?: number; until?: number }>; reset_at?: number } = {};
  try { file = JSON.parse(readFileSync(join(CACHE_DIR, "usage.json"), "utf8")); } catch {}
  const now = Date.now();
  const fresh = typeof file.reset_at === "number" && file.reset_at * 1000 > now; // an old day's counts are not today's
  const counts = fresh ? file.counts ?? {} : {};
  const api = settings.backend === "gemini-api";
  const primary = api ? geminiChain()[0]?.model ?? "gemini-flash-lite-latest" : settings.backend;
  const lim = file.limits?.[primary];
  return {
    primary,
    used: counts[primary]?.n ?? 0,
    limit: lim?.day ?? (api ? settings.dailyLimit : 0), // what Google reported, else the figure set in Setup
    learned: Boolean(lim?.day),
    resetAt: fresh ? file.reset_at! * 1000 : nextPacificMidnight(now),
    blockedUntil: lim?.until && lim.until * 1000 > now ? lim.until * 1000 : 0,
    models: Object.entries(counts).map(([name, c]) => ({ name, n: c.n, tokens: c.in + c.out })).sort((a, b) => b.n - a.n).slice(0, 8),
    api,
  };
}

function geminiChain() {
  const keys = new Map<string, string>();
  return settings.models.flatMap((m) => {
    if (!keys.has(m.keyId)) keys.set(m.keyId, readKey(m.keyId));
    const key = keys.get(m.keyId)!;
    return key ? [{ key, model: m.model }] : [];
  });
}

/** The secret a provider needs, read here and sent to the brain's stdin only (never to a page). */
function providerKey(id: string) {
  if (id === "claude") return readSecret("claude");
  if (id === "gemini") return readSecret("gemini-api");
  return readProviderKey(id);
}

function brainConfig() {
  return {
    backend: settings.backend,
    model: settings.model,
    vault: settings.vault,
    use_notes: settings.useNotes,
    key: settings.backend === "agy" ? "" : readSecret(settings.backend),
    providers: settings.backend === "multi" ? settings.providers.map(({ capDay, capMonth, ...p }) => ({ ...p, key: providerKey(p.id), cap_day: capDay, cap_month: capMonth })) : [],
    gemini_key: hasSecret("gemini-api") ? readSecret("gemini-api") : "", // voice input, whatever the brain
    chain: geminiChain(), // the ordered models to try; empty = the brain's own default order
    chat_days: settings.chatDays,
    name: settings.name,
  };
}

function send(msg: object) {
  brainProc?.stdin.write(JSON.stringify(msg) + "\n");
}

function startBrain() {
  const child = spawn(PY, ["-B", brain, "serve"]);
  brainProc = child;
  child.stderr.resume();
  child.stdin.on("error", () => {}); // a brain that already exited: no uncaught EPIPE ("exit" below reports it)
  let inbox = ""; // this child's own partial output: never mixed with a replacement process's
  child.stdout.on("data", (chunk) => {
    if (brainProc !== child) return; // a stopped brain that is still finishing must not answer the next question
    inbox += chunk;
    let end;
    while ((end = inbox.indexOf("\n")) >= 0) {
      const line = inbox.slice(0, end);
      inbox = inbox.slice(end + 1);
      let reply: unknown;
      try {
        reply = JSON.parse(line);
      } catch {
        reply = { error: "The brain sent something unreadable." };
      }
      pending?.(reply);
      pending = null;
    }
  });
  child.on("exit", () => {
    if (brainProc !== child) return;
    brainProc = null;
    pending?.({ error: "The brain stopped. Run: python3 pii/brain.py check" });
    pending = null;
    buildMenu();
  });
  child.on("error", () => {}); // "exit" above reports it
  send({ config: brainConfig() });
  buildMenu();
}

function stopBrain(now = false) {
  const child = brainProc;
  if (!child) return;
  brainProc = null; // the exit handler then ignores this child
  pending?.({ error: "Companion turned off." });
  pending = null;
  child.stdin.end(); // EOF: brain.py closes the model and the keyring proxy itself
  // on quit the app exits before a timer would fire, and the brain only sees EOF after its current question
  if (now) child.kill("SIGTERM");
  else setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 5000);
  buildMenu();
}

// The brain answers one request at a time, so requests wait in line here: two at once (the chat list and a
// question, say) can never share the one `pending` slot and swap answers.
let lifeGen = 0; // bumped by Sleep: a request queued before it must not start the brain afterwards
const REQUEST_TIMEOUT = 240_000; // above the brain's worst case: a 60 s turn, one retry, a follow-up and a note rebuild
let queue: Promise<unknown> = Promise.resolve();
function request(msg: object): Promise<unknown> {
  const life = lifeGen; // fixed when the request is made
  const run = () => new Promise<unknown>((resolve) => {
    if (life !== lifeGen) return resolve({ error: "Companion turned off." }); // Sleep came first: nothing is sent
    if (!brainProc) startBrain();
    // a wedged brain (a hung mount, a stalled model) must not leave the panel on its dots for ever
    const timer = setTimeout(() => {
      if (pending !== done) return;
      pending = null;
      resolve({ error: "The brain did not answer in time. It was restarted: try again." });
      stopBrain();
    }, REQUEST_TIMEOUT);
    const done = (reply: unknown) => {
      clearTimeout(timer);
      resolve(reply);
    };
    pending = done;
    send(msg);
  });
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

// the pending screenshot goes with this one question; `used` tells the page whether it was consumed
// A short command Dom can do itself (volume, pause, timer...): done here, no model, no screenshot. null = not one.
/** Files found or named in an answer: chips to open or drag. */
async function setFiles(paths: string[]) {
  files = [];
  for (const path of paths) try { files.push({ path, icon: await app.getFileIcon(path, { size: "normal" }) }); } catch {} // gone since: no chip
  return files.map((f) => basename(f.path));
}
// find a file, tidy Downloads (companion-files.ts): names and dates only, nothing leaves the computer
const shortPath = (p: string) => (p.startsWith(homedir() + sep) ? "~" + p.slice(homedir().length) : p);
const fileRows = (hits: { path: string; name: string; at: number }[]) => hits.map((h) => `- **${h.name.replace(/[*_`[\]]/g, " ")}**: ${shortPath(dirname(h.path))}, ${sayWhen(h.at, false)}`).join("\n") + "\n\nClick a file below to open it, or drag it into another app.";
/** "check yourself": looks at what is set up and allowed here. Nothing is sent, asked for or changed. */
async function checkSelf(): Promise<string> {
  const lines: Line[] = [], mac = OS === "darwin", add = (ok: boolean | null, what: string, fix?: string) => lines.push({ ok, what, ...(fix ? { fix } : {}) });
  const runs = (cmd: string, args: string[]) => sh(cmd, args).then(() => true, () => false);
  add(await runs(PY, ["-c", "import json, sqlite3, ssl"]), "Python, which runs Dom's brain", "run Dom's install line again");
  const free = Number(statfsSync(homedir()).bavail) * statfsSync(homedir()).bsize;
  add(free > 1e9, "free disk space", `only ${(free / 1e9).toFixed(1)} GB is left`);
  if (!mac) add(keyringOk(), "encrypted storage for your keys", "unlock or install a keyring (GNOME Keyring), or Dom cannot save a key"); // not on a Mac: asking the Keychain can open a dialog, and Dom stands still until it is answered
  const ready = settings.backend === "multi" ? settings.providers.filter((p) => p.enabled && (["agy", "codex", "ollama"].includes(p.id) || Boolean(providerKey(p.id)))).map((p) => p.id) : settings.backend === "agy" || hasSecret(settings.backend) || (settings.backend === "gemini-api" && listKeys().length) ? [settings.backend] : [];
  add(ready.length > 0, ready.length ? `an AI provider is set up (${ready.join(", ")}; the Test button in Settings asks it something)` : "No AI provider is set up", "Settings > Use the free setup, then add a free Gemini key");
  add(Notification.isSupported(), "notifications", "reminders cannot be shown on this desktop");
  if (OS !== "linux") add(globalShortcut.isRegistered("CommandOrControl+Alt+C"), "keyboard shortcuts", "another app uses the same keys; the menu-bar or tray icon does the same things");
  if (mac) {
    const state = (kind: "screen" | "microphone") => systemPreferences.getMediaAccessStatus(kind) as Access;
    // the screen never says "not asked yet", so a missing permission is only "not allowed yet"; asking happens at the first use
    add(state("microphone") === "granted" ? true : state("microphone") === "not-determined" ? null : false, "Microphone permission", state("microphone") === "not-determined" ? "macOS asks when you first speak" : accessPlan(OS, "microphone", state("microphone")).message);
    add(state("screen") === "granted" ? true : null, "Screen Recording permission", "not allowed yet; needed for screenshots and Control screen");
    add(systemPreferences.isTrustedAccessibilityClient(false) ? true : null, "Accessibility permission", "not allowed yet; needed only for Control screen"); // false: no prompt
  }
  if (features().wakeWord) add(listenInstalled() ? (settings.wake ? listenState() === "listening" || listenState() === "paused" || listenState() === "starting" : true) : null, "calling Dom by name", listenInstalled() ? `it is switched on but ${listenState()}; switch it off and on in Settings` : `not installed; ${listenerHow()}`);
  if (settings.useNotes) add(existsSync(settings.vault) ? true : null, "your notes folder", `${shortPath(settings.vault)} does not exist; choose another in Settings if you want answers from your notes`);
  add((await runs("pdftotext", ["-v"])) || (await runs(PY, ["-c", "import pypdf"])) ? true : null, "reading PDFs in /batch", "add pdftotext (package poppler-utils, or poppler with Homebrew)");
  add((await hasIndex(OS, sh)) ? true : null, "searching inside documents", OS === "win32" ? "not on Windows yet" : "this computer keeps no file index Dom can ask (GNOME's LocalSearch or Spotlight)");
  if (OS === "linux") add((await runs("systemctl", ["--user", "show-environment"])) && existsSync("/usr/bin/notify-send") ? true : false, "reminders", "they need a systemd user session and notify-send (package libnotify-bin)");
  return sayCheck(lines) + `\n\nDom ${appVersion || "(version unknown)"} on ${OS === "darwin" ? "macOS" : OS === "win32" ? "Windows" : "Linux"} ${process.getSystemVersion()}, Electron ${process.versions.electron}.`;
}

// ---------- "check for updates", "update yourself" (companion-update.ts): only when you type it ----------
const root = join(import.meta.dirname, "..", ".."); // <install folder>/app, or a checkout
const installedVersion = () => { try { return readFileSync(join(root, ".version"), "utf8").trim(); } catch { return ""; } }; // written by the installer; read again each time: it may be newer than this running Dom
let updating = false;
async function update(kind: "check" | "update"): Promise<string> {
  if (updating) return "The update is on its way. I close and open again by myself when it is ready.";
  const canSelf = OS !== "win32" && basename(root) === "app" && Boolean(installedVersion()); // Windows locks a running program's files
  const news = await lookForUpdate(appVersion, installedVersion() || appVersion, async (url, accept) => {
    const r = await fetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(20_000), redirect: "error" });
    return { status: r.status, text: (await r.text()).slice(0, 20_000_000) };
  }).catch((e: Error) => e);
  writeLog("main", "update", { kind, state: news instanceof Error ? "error" : news.state });
  if (news instanceof Error) return `I could not ask GitHub: ${news.name === "TimeoutError" ? "no answer in 20 seconds" : news.message}. Check the internet connection, or run the install line yourself:\n\n\`\`\`\n${installLine(OS)}\n\`\`\``;
  if (kind === "check" || news.state !== "behind" || !canSelf) return sayNews(news, appVersion, OS, canSelf);
  if ((await askApproval(win, `Update Dom from ${appVersion} to ${news.sha.slice(0, 7)}: download the install script from GitHub and run it. It takes a few minutes; then Dom closes and opens again. Chats, settings and keys stay.`)) === "no") return "Left as it is."; // always asked, in every permission mode
  if (updating) return "The update is on its way.";
  const c = updateCommand(news.sha, dirname(root)), logFile = join(LOGS_DIR, "update.log");
  let out: number;
  try { mkdirSync(LOGS_DIR, { recursive: true, mode: 0o700 }); out = openSync(logFile, "w", 0o600); } catch (e) { return `I could not start the update: ${(e as Error).message}. Your Dom works as before.`; }
  updating = true;
  const child = spawn(c.cmd, c.args, { env: { ...process.env, ...c.env }, cwd: homedir(), detached: true, stdio: ["ignore", out, out] }); // on its own: on a Mac the installer closes this Dom
  closeSync(out);
  const failed = (why: string) => { updating = false; writeLog("main", "update-failed", { why }); new Notification({ title: "The update did not finish", body: `Your Dom works as before. ${why}`.slice(0, 250) }).show(); };
  child.on("error", (e) => failed(e.message));
  child.on("exit", (code) => {
    if (code === 0 && news.sha.startsWith(installedVersion() || "-")) { // on a Mac the installer has normally closed this one by now and opened the new one
      // not app.relaunch(): it starts from this program's own file, which the update has just replaced
      const again = OS === "darwin" ? ["open", join(homedir(), "Applications", "Dom.app")] : [join(root, "electron", "node_modules", "electron", "dist", "electron"), ...process.argv.slice(1)];
      spawn("/bin/sh", ["-c", 'p=$1; shift; while kill -0 "$p" 2>/dev/null; do sleep 0.2; done; exec "$@"', "sh", String(process.pid), ...again],
        { cwd: homedir(), detached: true, stdio: "ignore" }).unref();
      app.quit();
    }
    else failed(readFileSync(logFile, "utf8").trim().split("\n").pop() || `The installer ended with code ${code}.`);
  });
  child.unref();
  return "Updating. You can go on working; I close and open again by myself when it is ready (a few minutes).";
}

async function tryFiles(text: string): Promise<{ say: string; desc: string; files?: string[] } | null> {
  const up = parseUpdate(text);
  if (up) return { say: await update(up), desc: up === "check" ? "Check for updates" : "Update Dom" };
  if (isCheck(text)) { writeLog("main", "check", {}); return { say: await checkSelf(), desc: "Check yourself" }; }
  const inside = parseInside(text); // before the search by name: "the pdf that mentions X" is about its text
  if (inside) {
    const hits = await findInside(inside, OS, homedir(), sh);
    writeLog("main", "inside", { hits: hits?.length ?? -1 });
    const what = inside.words.join(" ");
    if (!hits) return { desc: "Search inside documents", say: OS === "win32" ? "Searching inside documents does not work on Windows yet. *find the pdf about …* searches file names." : "This computer keeps no index of its documents that I can ask. *find the pdf about …* searches file names instead." };
    return { desc: "Search inside documents", files: await setFiles(hits.map((h) => h.path)), say: hits.length ? fileRows(hits)
      : `I found no such document with “${what}” in it. Only files your ${OS === "darwin" ? "Mac's Spotlight" : "desktop's own search"} has indexed can be found; a scanned page has no text to search.` };
  }
  const dir = (n: Parameters<typeof app.getPath>[0]) => { try { return app.getPath(n); } catch { return ""; } };
  const find = parseFind(text), tidy = find ? null : parseTidy(text), home = homedir(), downloads = myDownloads();
  if (find) {
    const { hits, cut } = await findFiles(find, find.where ? [downloads] : [downloads, dir("documents"), dir("desktop"), dir("pictures"), dir("videos"), dir("music")].filter((d) => d && d !== home), find.where ? {} : { then: [home] });
    writeLog("main", "find", { hits: hits.length, cut });
    const names = await setFiles(hits.map((h) => h.path));
    return { desc: "Find a file", files: names, say: hits.length
      ? fileRows(hits)
      : "I found no file like that by its name and date." + (cut ? " I stopped early because there are very many files." : "") + " Try one word from its name, or a different time." };
  }
  if (tidy === "undo") {
    if (settings.permission === "manual" && (await askApproval(win, "Put the tidied files back where they were")) === "no") return { say: "Cancelled.", desc: "Undo tidy" };
    const r = await undoTidy();
    writeLog("main", "tidy", { undo: true, back: r?.back ?? 0 });
    return { desc: "Undo tidy", say: !r ? "There is nothing to put back." : `Put ${r.back} file${r.back === 1 ? "" : "s"} back.` + (r.kept ? ` ${r.kept} stayed, because their old names are in use now or they were replaced.` : "") };
  }
  if (tidy) {
    const plan = await planTidy(downloads, Date.now() + (process.env.COMPANION_DATA_DIR ? Number(process.env.COMPANION_TEST_SHIFT) || 0 : 0)).catch(() => null);
    if (!plan?.moves.length) return { desc: "Tidy Downloads", say: "Your Downloads folder is already tidy (files from the last hour are left alone)." };
    if ((await askApproval(win, sayPlan(plan))) === "no") return { desc: "Tidy Downloads", say: "Left as it is." }; // always asked, in every permission mode: these are your files
    const r = await doTidy(plan);
    writeLog("main", "tidy", r);
    return { desc: "Tidy Downloads", say: `Moved ${r.moved} file${r.moved === 1 ? "" : "s"} into folders.` + (r.failed ? ` ${r.failed} could not be moved and stayed.` : "") + " Type *undo tidy* to put everything back." };
  }
  return null;
}

async function tryLocal(text: string): Promise<{ say: string; ai?: string; desc: string; files?: string[] } | null> {
  const f = await tryFiles(text);
  if (f) return f;
  const w = parseWatch(text);
  if (w) {
    if (w.kind === "page" && settings.permission === "manual" && (await askApproval(win, `Look at ${w.url} every 15 minutes`)) === "no") return { say: "Cancelled.", desc: "Watch" };
    const say = await watch.command(w);
    writeLog("main", "watch", { kind: w.kind, ok: say !== null });
    if (say !== null) return { say, desc: "Watch" };
  }
  const c = parseDay(text);
  if (c) {
    if (c.kind === "focus" && settings.permission === "manual" && (await askApproval(win, `Focus for ${c.mins} min (notifications are quiet meanwhile)`)) === "no") return { say: "Cancelled.", desc: "Focus session" };
    const r = await day.command(c, lastAnswer);
    writeLog("main", "day", { kind: c.kind, ok: Boolean(r) });
    if (r) {
      if (r.quiz) win?.webContents.send("command", "quiz");
      return { say: r.say, desc: "My day", ...(r.file ? { files: await setFiles([r.file]) } : {}) };
    }
  }
  const a = parseLocal(text, settings.name.split(" ")[0]);
  if (!a) return null;
  const desc = describeLocal(a), rid = newRid();
  if (settings.permission === "manual" && (await askApproval(win, desc)) === "no") return { say: "Cancelled.", desc };
  try {
    const r = await runLocal(a, {
      clipboard: () => clipboard.readText(),
      open: async (t) => { if (/^https?:\/\//.test(t)) return shell.openExternal(t); const e = await shell.openPath(t); if (e) throw new Error(e); }, // a link or a folder, never a program (macOS, Windows)
      remind: (sec, note) => day.remind(sec, note), // macOS, Windows: kept in day.json, so it survives quitting and updating
    });
    writeLog("main", "local", { kind: a.kind, ok: true }, rid);
    return { ...r, desc };
  } catch (e) {
    writeLog("main", "local", { kind: a.kind, ok: false, error: (e as Error).message }, rid);
    return null; // the tool is missing here: the model may still manage
  }
}

let appVersion = ""; // the Mac installer writes .version (no git there: on a Mac without Apple's developer tools, running git opens an install dialog)
try { appVersion = readFileSync(join(import.meta.dirname, "..", "..", ".version"), "utf8").trim(); } catch {}
if (!appVersion && OS !== "darwin") try { appVersion = execFileSync("git", ["-C", join(import.meta.dirname, ".."), "rev-parse", "--short", "HEAD"], { timeout: 3000 }).toString().trim(); } catch {}
let lastRid = ""; // the newest request's id, for the feedback form
function ask(question: string): Promise<unknown> {
  const image = shot ? { mime: shotMime, data: shot } : undefined;
  shot = null;
  const rid = (lastRid = newRid());
  writeLog("main", "ask", { chars: question.length, image: Boolean(image), backend: settings.backend, chain: settings.models.length }, rid);
  return request({ question, image, chat: chatId, rid });
}

// GNOME's own picker via the screenshot portal. The mascot hides meanwhile so it is not in the picture;
// the file the portal saved is read and deleted, so no screenshot is left on disk.
let screenshotting = false; // one picker at a time
// macOS and Windows: the whole primary screen, taken by Electron itself (macOS asks for Screen Recording once).
async function grabScreen(origin: BrowserWindow | null): Promise<{ ok?: true; error?: string }> {
  try {
    const refused = await askScreen();
    if (refused) return { error: refused };
    await new Promise((r) => setTimeout(r, 250)); // the mascot has finished hiding
    const size = screen.getPrimaryDisplay().size;
    const [src] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    if (!src || src.thumbnail.isEmpty()) return { error: "Screenshot failed." };
    if (!origin || origin.isDestroyed() || win !== origin) return { error: "Screenshot cancelled." };
    const small = shrinkImage(src.thumbnail.toPNG());
    shot = small.data;
    shotMime = small.mime;
    return { ok: true };
  } catch {
    return { error: "Screenshot failed." };
  } finally {
    screenshotting = false;
    if (on) win?.showInactive();
  }
}
function takeScreenshot(): Promise<{ ok?: true; error?: string }> {
  if (screenshotting) return Promise.resolve({ error: "A screenshot is already being taken." });
  screenshotting = true;
  const origin = win; // the page this capture belongs to
  win?.hide();
  if (OS !== "linux") return grabScreen(origin);
  return new Promise((resolve) => {
    execFile(PY, ["-I", screenshotScript], { timeout: 130_000 }, (err, stdout) => {
      screenshotting = false;
      if (on) win?.showInactive();
      const path = stdout.trim();
      if (err) return resolve({ error: "Screenshot failed." }); // the helper's own message stays out of the page
      if (!path) return resolve({ error: "Screenshot cancelled." });
      try {
        if (statSync(path).size > 15_000_000) throw new Error("image too large");
        if (!origin || origin.isDestroyed() || win !== origin) return resolve({ error: "Screenshot cancelled." }); // its page is gone: nothing is attached unseen
        const small = shrinkImage(readFileSync(path));
        shot = small.data;
        shotMime = small.mime;
        resolve({ ok: true });
      } catch (e) {
        resolve({ error: "Could not read the screenshot." });
      } finally {
        try { unlinkSync(path); } catch {}
      }
    });
  });
}

// Speech: each OS has its own voice. The text goes in on stdin, never argv: an answer can hold filled-in personal details.
const VOICE = {
  linux: { cmd: "spd-say", args: ["-w", "-e"], stop: ["-C"] },
  darwin: { cmd: "say", args: [], stop: null },
  win32: { cmd: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak([Console]::In.ReadToEnd())"], stop: null },
}[OS];
function speak(text: string) {
  if (speaker) {
    speaker.kill();
    speaker = null;
    if (VOICE.stop) spawn(VOICE.cmd, VOICE.stop).on("error", () => {});
    return false;
  }
  if (!text) return false;
  const p = spawn(VOICE.cmd, VOICE.args, { stdio: ["pipe", "ignore", "ignore"] });
  speaker = p;
  p.on("error", () => {});
  p.on("exit", () => {
    if (speaker === p) speaker = null;
    win?.webContents.send("speaking", false);
  });
  p.stdin?.end(text);
  return true;
}

/** The ordered model list from the page: only keys that exist, plain model names, no repeats, at most 12. */
function cleanModels(raw: unknown): Settings["models"] {
  if (!Array.isArray(raw)) return settings.models;
  const have = new Set(listKeys().map((k) => k.id)), seen = new Set<string>(), out: Settings["models"] = [];
  for (const m of raw as { keyId?: unknown; model?: unknown }[]) {
    if (typeof m?.keyId !== "string" || typeof m.model !== "string" || !have.has(m.keyId) || !/^[\w.\-]{1,80}$/.test(m.model)) continue;
    const id = m.keyId + "/" + m.model;
    if (!seen.has(id) && out.length < 12) { seen.add(id); out.push({ keyId: m.keyId, model: m.model }); }
  }
  return out;
}

// Chat retention "when Dom quits or sleeps": the unstarred chats go (done here, not by the brain, which may be
// stopped before it can)
function forgetChats(cutoff = Date.now()) {
  if (settings.chatDays !== -1) return;
  try {
    for (const n of readdirSync(CHATS_DIR)) {
      if (!n.endsWith(".json")) continue;
      const path = join(CHATS_DIR, n);
      if (statSync(path).mtimeMs > cutoff) continue; // written after Sleep or Quit: the next session's chat
      let starred = false;
      try { starred = JSON.parse(readFileSync(path, "utf8")).starred === true; } catch {}
      if (!starred) unlinkSync(path);
    }
  } catch {}
}

// ---------- listening for the name: only while it is switched on, the companion is awake and the recogniser is installed ----------
let wakeTimer: NodeJS.Timeout | null = null;
function syncListener() {
  if (settings.wake && on && features().wakeWord && listenInstalled()) startListening(wakeList());
  else stopListening();
}
listenHooks(
  async () => { // the name was heard
    if (!on || !win || busy) return resumeListening();
    // a name is not proof of a person: a video, a call or another phone can say it. Not while sound is playing or nobody is here.
    const v = wakeVerdict({ strict: settings.wakeStrict, playing: settings.wakeStrict ? await soundPlaying(app.getAppMetrics().map((p) => p.pid)) : false, idleS: settings.wakeStrict ? powerMonitor.getSystemIdleTime() : 0 });
    if (!v.ok) { writeLog("main", "wake-ignored", { why: v.why }); return resumeListening(); }
    if (!on || !win || busy || !settings.wake) return resumeListening(); // things can change while the sound was checked (wake switched off, asleep)
    win.show(); // focused: Escape (the 3 s cancel) must reach the page, not the app you were in
    win.focus();
    win.webContents.send("command", "wake");
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = setTimeout(resumeListening, 120_000); // the page says when it is done; this is the backstop
  },
  () => { sendPrefs(); buildMenu(); },
);

function applySettings(next: Settings) {
  setPermission(next.permission);
  setPointerEnabled(next.pointer !== false);
  const waterWas = settings.water && Boolean(waterTimer);
  settings = next;
  if ((settings.water && on) !== waterWas) scheduleWater();
  saveSettings(settings);
  send({ config: brainConfig() });
  stopWatch?.();
  stopWatch = settings.reactClaude && on ? watchClaude((mood) => win?.webContents.send("claude-activity", mood)) : null;
  sendPrefs();
  buildMenu();
  syncListener();
}

// Linux has no power events in Electron, so its power supply is read directly; macOS and Windows tell us
function onBatteryNow() { return OS === "linux" ? onBattery() : powerMonitor.isOnBatteryPower(); }

// ---------- start at login: a standard XDG autostart entry, written or removed from the tray ----------
const autostartFile = join(homedir(), ".config", "autostart", "desktop-companion.desktop");
const autostartOn = () => (OS === "linux" ? existsSync(autostartFile) : app.getLoginItemSettings({ args: loginArgs() }).openAtLogin);
const loginArgs = () => [...(app.isPackaged ? [] : [join(import.meta.dirname, "companion.js")]), "--background"]; // a development run starts electron with the script
function setAutostart(enable: boolean) {
  if (OS !== "linux") return app.setLoginItemSettings({ openAtLogin: enable, path: process.execPath, args: loginArgs() }); // macOS login item, Windows Run key
  try {
    if (!enable) return existsSync(autostartFile) && unlinkSync(autostartFile);
    mkdirSync(join(homedir(), ".config", "autostart"), { recursive: true });
    const script = join(import.meta.dirname, "..", "scripts", "companion.sh");
    writeFileSync(autostartFile, [
      "[Desktop Entry]", "Type=Application", "Name=Dom", "Comment=Dom, your desktop companion",
      `Exec=sh "${script.replace(/(["`$\\])/g, "\\$1")}" --background`, "X-GNOME-Autostart-enabled=true", "X-GNOME-Autostart-Delay=5", "",
    ].join("\n"));
  } catch (e) {
    dialog.showErrorBox("Start at login", (e as Error).message);
  }
}

// ---------- tray ----------

function setOn(next: boolean) {
  on = next;
  tray?.setImage(trayIcon(on));
  if (on) {
    void day.start();
    watch.start();
    if (!brainProc) startBrain();
    if (win) win.showInactive();
    else createWindow(); // shown on ready-to-show
  } else {
    // Sleep: only the tray stays. The mascot page is destroyed (frees its renderer process),
    // and the brain, model and keyring proxy end. A running plan stops, and control mode ends with it.
    lifeGen++; // queued mascot requests are dropped, not run on a restarted brain
    void day.stop();
    watch.stop();
    abortAct();
    batch?.stop(); // a folder run saves its place and ends (Sleep or Quit)
    void setScreenMode(false);
    win?.destroy();
    if (speaker) speak("");
    const old = brainProc, cutoff = Date.now();
    if (settings.chatDays === -1) send({ forget_at_exit: true }); // the brain removes the chats it saved, even an answer that finishes in its last seconds
    stopBrain();
    if (old && old.exitCode === null) old.once("exit", () => forgetChats(cutoff)); // after it can no longer write
    else forgetChats(cutoff);
  }
  applySettings(settings); // starts or stops the Claude Code watcher
}


async function toggleScreenMode(want = !screenModeOn()) {
  if (!features().screenControl) return void win?.webContents.send("notice", "Control screen is not available on Windows yet. Form filling in Dom's own browser works everywhere.");
  const tell = (text: string, kind = "status") => { win?.webContents.send("notice", text, kind); sendPrefs(); buildMenu(); };
  if (want && !screenModeOn()) { // a person says yes every time, however it was asked for: a shortcut or a tray click alone is not enough
    if (busy) return tell("Dom is still busy. Turn Control on when this is done.");
    busy = true; // one card at a time
    buildMenu();
    let yes: string;
    try {
      yes = await askApproval(win, controlCard(settings.permission));
    } finally {
      busy = false;
    }
    if (yes === "no") return tell("Control stays off.");
  }
  const r = await setScreenMode(want, () => { sendPrefs(); buildMenu(); }); // on Linux GNOME asks too
  if (r.error) tell("Control screen was not allowed: " + r.error, "error");
  else tell(r.on ? "Control mode is on: tell me what to do on the screen." : "Control mode is off.");
}

// The tray picture is dark on transparent: macOS recolours a "template" image itself; a dark Windows taskbar needs it white.
function trayIcon(isOn: boolean): NativeImage {
  const name = isOn ? "tray-on" : "tray-off";
  if (OS === "win32" && nativeTheme.shouldUseDarkColors) {
    const big = nativeImage.createFromPath(join(assets, name + "@2x.png")), { width, height } = big.getSize(), bmp = big.toBitmap();
    for (let i = 0; i < bmp.length; i += 4) { bmp[i] = bmp[i + 1] = bmp[i + 2] = 255; } // colour only: the alpha stays the picture
    return nativeImage.createFromBitmap(bmp, { width, height });
  }
  const img = nativeImage.createFromPath(join(assets, name + ".png"));
  if (OS === "darwin") img.setTemplateImage(true);
  return img;
}
nativeTheme.on("updated", () => tray?.setImage(trayIcon(on)));

/** The name, then the other spellings: what the listener answers to. */
const wakeList = () => cleanNames(`${settings.name}, ${settings.wakeNames}`);
const cleanName = (raw: unknown) => (typeof raw === "string" ? raw.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 20) : "") || "Dom";
const stateWord = () => (!on ? "asleep" : !brainProc ? "brain stopped" : busy ? "working…" : "ready");

// ---------- the home panel: what opening the app (or clicking its tray icon) shows, like a VPN client ----------
let homeWin: BrowserWindow | null = null;
const homeState = () => ({
  on, name: settings.name, text: `${settings.name} · ${BACKEND_NAMES[settings.backend]} · ${stateWord()}`, autostart: autostartOn(),
  shortcuts: shortcutsText(),
});
function openHome() {
  if (homeWin) { homeWin.show(); return homeWin.focus(); }
  homeWin = new BrowserWindow({
    width: 340, height: 400, useContentSize: true, icon: join(assets, "dom-icon.png"), title: settings.name, resizable: false, maximizable: false, autoHideMenuBar: true,
    webPreferences: { preload: join(assets, "home-preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  homeWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  homeWin.webContents.on("will-navigate", (e) => e.preventDefault());
  homeWin.loadFile(join(assets, "home.html"));
  homeWin.on("closed", () => { homeWin = null; });
}
function pushHome() { if (homeWin && !homeWin.isDestroyed()) homeWin.webContents.send("home:state", homeState()); }

function buildMenu() {
  if (!tray) return;
  pushHome();
  const state = stateWord();
  tray.setToolTip(`${settings.name}: ${BACKEND_NAMES[settings.backend]}, ${state}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${settings.name} · ${BACKEND_NAMES[settings.backend]} · ${state}`, enabled: false },
    { label: `Open ${settings.name}`, enabled: on, click: openInput },
    { label: "Show the panel", visible: OS === "darwin", click: openHome },
    { label: "New chat", enabled: on && !busy, click: () => { newChat(); win?.webContents.send("new-chat"); } },
    { label: "Speak", enabled: on, click: () => sendCommand("speak") },
    { label: "Control screen", visible: features().screenControl, type: "checkbox", checked: screenModeOn(), enabled: on, click: (i) => toggleScreenMode(i.checked) },
    { visible: features().wakeWord, label: `Listen for “${settings.name}”`, type: "checkbox", checked: settings.wake && listenState() !== "off" && listenState() !== "missing",
      enabled: on && listenInstalled(), click: (i) => applySettings({ ...settings, wake: i.checked }) },
    { type: "separator" },
    { label: on ? "Sleep (keep only this icon)" : "Wake up", click: () => setOn(!on) },
    { label: "Dashboard…", click: () => openDashboard() },
    { label: "Settings…", click: openSetup },
    { label: "Quit", click: () => app.quit() },
  ]));
}

// asks, then has the brain delete (in its queue, so after any running question) and reports only what really happened
async function clearData(what: "chats" | "cache"): Promise<{ ok?: true; message?: string; error?: string }> {
  const opts: Electron.MessageBoxSyncOptions = { type: "question", buttons: ["Cancel", "Delete"], defaultId: 0, cancelId: 0,
    message: what === "chats" ? "Delete all saved chats? This cannot be undone." : "Clear the cache?",
    detail: what === "chats" ? CHATS_DIR + "\nStarred chats are deleted too." : "The redacted copy of your notes (rebuilt on the next question) and the logs. Sign-ins are kept." };
  const r = setupWin ? dialog.showMessageBoxSync(setupWin, opts) : dialog.showMessageBoxSync(opts);
  const noun = what === "chats" ? "chats" : "cache";
  if (r !== 1) return { ok: true, message: what === "chats" ? "Nothing deleted." : "Nothing cleared." };
  const res = (await request({ clear: what })) as { failed?: string[]; error?: string };
  // after a deletion that may have removed some chat files, the selected chat must not outlive them (also when it failed half-way)
  const resetChat = () => {
    chatGen++; // a reply still on its way can no longer bring the deleted chat back
    chatId = null;
    if (busy) resetAfterAnswer = true; // the page cannot take a new chat while it waits: it gets it when the answer is in
    else win?.webContents.send("new-chat");
  };
  if (res.error || res.failed?.length) {
    if (what === "chats") resetChat();
    return { error: `Could not ${what === "chats" ? "delete" : "clear"} the ${noun}${res.failed?.length ? " (" + res.failed.join(", ") + ")" : ""}: ${res.error ?? "check the folder's permissions"}.` };
  }
  if (what === "chats") resetChat();
  return { ok: true, message: what === "chats" ? "All saved chats deleted." : "Cache cleared." };
}

// GNOME custom shortcuts (Wayland lets apps grab no global keys): each runs companion.sh with a flag
function installShortcuts(): Promise<{ ok?: true; message?: string; error?: string }> {
  return new Promise((resolve) => execFile("sh", [join(import.meta.dirname, "..", "scripts", "install-shortcuts.sh")],
    (err, out) => resolve(err ? { error: err.message } : { ok: true, message: "Installed:\n" + out.trim() })));
}

// a command from a shortcut, the tray or a second launch, carried out by the page
function sendCommand(cmd: "toggle" | "speak" | "screenshot" | "wake") {
  if (!win) return;
  win.showInactive();
  win.webContents.send("command", cmd);
}

function openInput() {
  if (!win) return;
  win.show();
  win.focus();
  win.webContents.send("command", "toggle");
}

// Started by the system at login (no panel, no fuss) or by the user (the panel shows)? Linux and Windows pass --background;
// macOS tells us itself.
const atLogin = () => process.argv.includes("--background") || (OS === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin);

function startCompanion() {
  void day.start();
  watch.start();
  if (OS === "darwin") app.dock?.hide(); // menu-bar app: no Dock icon
  if (!tray) tray = new Tray(trayIcon(true));
  if (OS !== "linux") { // an AppIndicator on GNOME has no click event; the launcher opens the panel there
    if (OS !== "darwin") tray.on("click", openHome); // on a Mac the same click already opens the menu, which has "Show the panel"
    const keys: [string, () => void][] = [["C", openInput], ["V", () => sendCommand("speak")], ["S", () => sendCommand("screenshot")],
      ...(features().screenControl ? [["X", () => void toggleScreenMode()] as [string, () => void]] : [])];
    for (const [k, fn] of keys) globalShortcut.register(`CommandOrControl+Alt+${k}`, () => (on ? fn() : void 0));
  }
  powerMonitor.on("resume", () => void day.tick()); // what came due while the computer slept is said at once
  setOn(true);
  win?.webContents.once("did-finish-load", () => runFlagsAtStart(process.argv));
  if (!atLogin() && !process.argv.some((a) => /^--(toggle-talk|speak|screen|control)$/.test(a))) openHome();
}
let runFlagsAtStart = (_argv: string[]) => {}; // set once the flag handler exists (below)

// ---------- setup page API ----------

function brainStatus(): Promise<unknown> {
  return new Promise((resolve) =>
    execFile(PY, ["-B", brain, "status"], { timeout: 20000, env: { ...process.env, COMPANION_VAULT: settings.vault } },
      (err, out) => {
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve({ error: err?.message ?? "status failed" });
        }
      }));
}

// the notes folder: an absolute existing folder, never a Confidential one (or inside one); else the one in use
function vaultChoice(raw: unknown): string {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v) return settings.vault;
  try {
    // resolved first: a link that points into Confidential has no such part in its own path
    const real = realpathSync(v);
    const inConfidential = (p: string) => p.split(sep).some((part) => part.toLowerCase() === "confidential");
    if (!isAbsolute(v) || !statSync(real).isDirectory() || inConfidential(v) || inConfidential(real)) return settings.vault;
  } catch {
    return settings.vault;
  }
  return v;
}

function registerIpc() {
  // every companion channel answers only the mascot page; the setup page has its own checks (setup:*)
  const fromMascot = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => Boolean(win && e.sender === win.webContents);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleMascot = (channel: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: any[]) => unknown) =>
    ipcMain.handle(channel, (e, ...a) => (fromMascot(e) ? fn(e, ...a) : null));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onMascot = (channel: string, fn: (e: Electron.IpcMainEvent, ...a: any[]) => void) =>
    ipcMain.on(channel, (e, ...a) => { if (fromMascot(e)) fn(e, ...a); });
  onMascot("companion:fit", (event, w: unknown, h: unknown, open: unknown, form: unknown) => {
    if (!win || event.sender !== win.webContents || typeof w !== "number" || typeof h !== "number") return;
    if (!(w > 0 && w < 2000 && h > 0 && h < 2000)) return;
    fit(w, h, open === true, form === true);
  });
  // links in answers: https only, opened in the default browser (the page itself never navigates)
  onMascot("companion:open-link", (_event, url: unknown) => {
    if (typeof url !== "string" || url.length > 2000) return;
    try {
      if (new URL(url).protocol === "https:") shell.openExternal(url);
    } catch {}
  });
  onMascot("companion:asleep", (_event, value: unknown) => {
    asleep = value === true;
    updatePolling();
  });
  onMascot("companion:drag", (event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) event.sender.startDrag({ file: f.path, icon: f.icon });
  });
  onMascot("companion:show-file", (_event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) shell.openPath(f.path);
  });
  // one question to the model, tracking the chat it belongs to (used by a typed question and by a local "summarize the clipboard")
  const askTracked = async (asked: string) => {
    const hadShot = Boolean(shot);
    const gen = ++chatGen; // any older chat-history reply still on its way is now stale
    const reply = (await ask(asked)) as { files?: { name: string; path: string }[]; error?: string; answer?: string; chat?: string };
    files = [];
    const vault = vaultReal();
    for (const f of reply.files ?? []) {
      // brain.py checked these; check again here, since this side hands them to the desktop
      try {
        const real = realpathSync(f.path);
        if (!real.startsWith(vault + sep) || /(^|\/)confidential(\/|$)/i.test(real.slice(vault.length))) continue;
        files.push({ path: real, icon: await app.getFileIcon(real, { size: "normal" }) });
      } catch {} // moved or deleted since the answer: no icon for it
    }
    lastAnswer = reply.answer ?? "";
    if (gen === chatGen) chatId = reply.chat ?? chatId; // not if the user chose another chat meanwhile
    return { ...reply, files: files.map((f) => f.path.split(sep).pop()), shotUsed: hadShot };
  };
  // busy is held from the first moment (a local command may wait for its approval card) and released in every case
  const release = () => {
    busy = false;
    buildMenu();
    if (resetAfterAnswer) { resetAfterAnswer = false; win?.webContents.send("new-chat"); } // a Delete All that came meanwhile
  };
  handleMascot("companion:ask", async (_event, question: unknown) => {
    if (typeof question !== "string" || !question.trim() || question.length > 24000) return { error: "Empty or too long." }; // typed text is capped at 4000 by the box; pasted text is kept as a chip and joins here
    if (busy) return { error: "Still thinking about the last one.", shotUsed: false }; // the screenshot stays pending
    busy = true;
    buildMenu();
    try {
      const local = await tryLocal(question);
      if (local && !local.ai) { lastAnswer = local.say; return { answer: local.say, filled: [], files: local.files ?? [], shotUsed: false }; }
      return await askTracked(local?.ai ?? question); // "summarize my clipboard": the copied text goes to the model as the request
    } finally {
      release();
    }
  });

  // the microphone button asks here first: on a Mac the permission is the app's, and a refusal needs a clear message
  handleMascot("companion:mic-access", async () => {
    const plan = accessPlan(OS, "microphone", OS === "darwin" ? systemPreferences.getMediaAccessStatus("microphone") : "granted");
    if (plan.act === "ask" && !(await systemPreferences.askForMediaAccess("microphone"))) return { error: accessPlan(OS, "microphone", "denied").message };
    if (plan.act === "settings") { void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?" + plan.pane); return { error: plan.message }; }
    return { ok: true };
  });

  // "Run on a folder" (/batch in the chat): pii/batch.py in its own process; progress goes to the chat's work log
  handleMascot("companion:batch", async (_event, action: unknown) => {
    if (action === "stop") { if (!batch) return { error: "No folder run is going." }; batch.stop(); return { ok: true }; }
    if (batch || batchStarting) return { error: "A folder run is already going. Type /batch stop to stop it." };
    const startGen = lifeGen, origin = win; // Sleep or Quit while the dialogs are open must not let the run start
    batchStarting = true; // reserved before the first dialog: a second /batch cannot pass this check while the folders are being chosen
    try {
    const pick = async (title: string, make: boolean) => {
      const r = await dialog.showOpenDialog(win!, { title, properties: ["openDirectory", ...(make ? ["createDirectory" as const] : [])] });
      return r.canceled ? null : r.filePaths[0] ?? null;
    };
    const src = await pick("Folder with the files to go through", false);
    if (!src || lifeGen !== startGen) return { error: "Cancelled." };
    const out = await pick("Folder where Dom may put the results (your originals are never changed)", true);
    if (!out || lifeGen !== startGen) return { error: "Cancelled." };
    if (!allowedFolder(src) || !allowedFolder(out)) return { error: "A folder named Confidential is never used." };
    const kinds = Object.keys(BATCH_TASKS) as BatchTask[];
    const choice = await dialog.showMessageBox(win!, { type: "question", message: "What should Dom make for each file?", buttons: [...kinds.map((k) => BATCH_TASKS[k]), "Cancel"], cancelId: kinds.length, defaultId: 0,
      detail: "Text, Markdown, Word and PDF files. It can be stopped at any time and picks up where it left off." });
    if (choice.response >= kinds.length || lifeGen !== startGen) return { error: "Cancelled." };
    const task = kinds[choice.response]!;
    const run = startBatch({ python: PY, script: join(import.meta.dirname, "..", "..", "pii", "batch.py"), config: brainConfig(), src, out, task,
      onProgress: (e) => { if (win === origin && lifeGen === startGen) win?.webContents.send("act-progress", e); } }); // not to a page woken up later
    batch = run;
    buildMenu();
    const end = await run.done;
    if (batch === run) batch = null; // only this run's own handle
    buildMenu();
    return { ...end, note: end.folder ? day.importFolder(end.folder, task) : "" }; // its cards and deadlines join My day
    } finally { batchStarting = false; }
  });

  // "Do it": fill a form in Dom's browser or act on the screen, each step approved on a card (companion-act.ts)
  registerAct(() => win);
  handleMascot("companion:act", async (_event, text: unknown) => {
    if (typeof text !== "string" || !text.trim() || text.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still busy with the last one." };
    busy = true;
    buildMenu();
    try {
      const local = await tryLocal(text);
      if (local && !local.ai) return { say: local.say, done: [local.desc], skipped: [], files: local.files ?? [] };
      if (local?.ai) {
        const r = await askTracked(local.ai);
        return r.error ? { error: r.error } : { say: r.answer ?? "", done: [], skipped: [] };
      }
      // the page decides from its own copy of the switch; this side decides for real: no Control, no look at the screen
      if (!screenModeOn() && !urlIn(text)) return { error: "Control is off, so nothing was done. Turn it on and try again." };
      const r = await act(text, { request, mascot: () => win, progress: (e) => win?.webContents.send("act-progress", e) });
      if ("error" in r) return r;
      // keep the exchange in the chat, so the history and the feedback form can see what was asked and done
      const a = [r.answer || r.say, ...(r.done.length ? ["Done: " + r.done.join("; ")] : []), ...(r.skipped.length ? ["Skipped: " + r.skipped.join("; ")] : [])].filter(Boolean).join("\n");
      const saved = (await request({ turn: { q: text, a, chat: chatId } })) as { chat?: string };
      if (saved.chat) chatId = saved.chat;
      return { ...r, chat: chatId };
    } catch (e) {
      return { error: (e as Error).message };
    } finally {
      release();
    }
  });

  // My day in the panel: the strip over an empty chat, and the review cards
  handleMascot("companion:day", () => day.strip());
  handleMascot("companion:quiz", (_event, id: unknown, g: unknown) => (id === undefined ? day.quiz() : day.grade(id, g)));
  handleMascot("companion:is-command", (_event, text: unknown) => typeof text === "string" && Boolean(isCheck(text) || parseUpdate(text) || parseInside(text) || parseDay(text) || parseFind(text) || parseTidy(text) || parseWatch(text) || parseLocal(text, settings.name.split(" ")[0])));
  handleMascot("companion:screenshot", async () => (busy ? { error: "Still thinking." } : takeScreenshot()));
  onMascot("companion:clear-shot", () => (shot = null));
  // an image pasted into the box (Ctrl+V): it becomes the pending screenshot, the same as one from the picker
  handleMascot("companion:paste-shot", (_event, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 20_000_000) return { error: "That image is too large or not an image." };
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) return { error: "That is not an image Dom can read." };
    const small = shrinkImage(img.toPNG());
    shot = small.data;
    shotMime = small.mime;
    return { ok: true };
  });
  handleMascot("companion:transcribe", async (_event, wav: unknown) => {
    if (!(wav instanceof Uint8Array) || wav.length < 1000 || wav.length > 10_000_000) return { error: "No usable recording." };
    if (busy) return { error: "Still thinking about the last one." };
    busy = true;
    buildMenu();
    try {
      return await request({ transcribe: Buffer.from(wav).toString("base64") });
    } finally {
      busy = false;
      buildMenu();
    }
  });
  handleMascot("companion:stroll", () => stroll());
  // the conversation to show when the panel opens: the current one, or the newest recent one on disk
  handleMascot("companion:history", async () => {
    const gen = chatGen;
    const r = (await request({ history: chatId })) as { chat?: string | null; turns?: unknown[] };
    if (gen !== chatGen) return { turns: [], stale: true }; // New chat, another chat or a question came first
    chatId = r.chat ?? null;
    return r;
  });
  onMascot("companion:new-chat", () => newChat());
  // previous chats: list, open one, star (kept forever), delete. All wait in line behind other brain requests.
  handleMascot("companion:chats", () => request({ chats: true }));
  handleMascot("companion:open-chat", async (_event, id: unknown) => {
    if (busy || typeof id !== "string" || !CHAT_ID.test(id)) return { turns: [] };
    const gen = ++chatGen;
    chatId = id;
    const r = (await request({ history: id })) as { missing?: boolean };
    if (gen !== chatGen) return { turns: [], stale: true };
    if (r.missing) chatId = null; // gone since the list was drawn: never continue (or show) another chat instead
    return r;
  });
  onMascot("companion:star-chat", (_event, id: unknown, starred: unknown) => {
    if (typeof id !== "string") return;
    if (!brainProc) startBrain();
    send({ star: id, on: starred === true });
  });
  handleMascot("companion:delete-chat", async (_event, id: unknown) => {
    if (typeof id !== "string" || !CHAT_ID.test(id)) return { ok: false };
    const r = (await request({ delete_chat: id })) as { deleted?: boolean };
    if (r.deleted && id === chatId) newChat();
    return { ok: r.deleted === true };
  });
  // dragging the mascot itself: once the page says a drag started, the window follows the real cursor (read
  // here, so it cannot drift the way page coordinates do while the window moves under them) until the release
  onMascot("companion:drag-start", (event) => {
    if (!win || event.sender !== win.webContents || dragTimer) return;
    stopWalk();
    const b = win.getBounds(), c = screen.getCursorScreenPoint();
    const off = { x: c.x - b.x, y: c.y - b.y };
    const until = Date.now() + 120_000; // a drag never lasts this long: a lost release cannot leave it running
    dragTimer = setInterval(() => {
      if (!win || Date.now() > until) return stopDrag();
      const p = screen.getCursorScreenPoint();
      win.setPosition(p.x - off.x, p.y - off.y);
    }, 16);
  });
  onMascot("companion:drag-end", () => {
    stopDrag();
    if (win) win.setBounds(clampToScreen(win.getBounds()));
    onMoved(); // saves the place and picks the side to open towards
  });
  handleMascot("companion:screen-mode", async (_event, want: unknown) => {
    await toggleScreenMode(want === true);
    return screenModeOn();
  });
  onMascot("companion:reminded", (_event, later: unknown) => scheduleWater(later === true ? 10 * 60 * 1000 : WATER_EVERY));
  onMascot("companion:copy", () => lastAnswer && clipboard.writeText(lastAnswer));
  handleMascot("companion:speak", () => speak(lastAnswer));
  // permission mode (under the chat) and the usage dial; both read or set only plain values
  // feedback: what you typed, the chat so far (redacted by the brain) and the app's own recent events go to the brain,
  // which saves the raw record first and then has the model write up what happened (pii/brain.py, Brain.feedback)
  handleMascot("companion:feedback", async (_event, raw: unknown) => {
    const r = (raw ?? {}) as { category?: unknown; text?: unknown; quick?: unknown };
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) return { error: "Write a few words first." };
    if (text.length > 1500) return { error: "Too long: 1500 characters at most." };
    const category = ["answer", "action", "permission", "speed", "voice", "other"].includes(String(r.category)) ? String(r.category) : "other";
    writeLog("main", "feedback-request", { category, chars: text.length }, lastRid || undefined);
    const settingsView = { backend: settings.backend, permission: settings.permission, activity: settings.activity, chatDays: settings.chatDays,
      useNotes: settings.useNotes, wake: settings.wake, models: settings.models.length, roam: settings.roam };
    return request({ feedback: { category, text, quick: r.quick === true, chat: chatId, rid: lastRid, events: recentEvents(100), settings: settingsView, version: appVersion } });
  });
  onMascot("companion:listen-resume", () => {
    if (wakeTimer) clearTimeout(wakeTimer);
    resumeListening();
  });
  onMascot("companion:permission", (_event, mode: unknown) => {
    if (mode !== "manual" && mode !== "plan" && mode !== "auto") return;
    settings = { ...settings, permission: mode };
    saveSettings(settings);
    setPermission(mode);
    sendPrefs();
  });
  handleMascot("companion:usage", () => readUsage());
  onMascot("companion:open-dashboard", (_event, tab: unknown) => openDashboard(tab === "chats" || tab === "storage" || tab === "day" ? tab : "usage"));
  onMascot("companion:open-settings", () => openSetup());

  // setup page: only these calls, and only from the setup window
  const fromSetup = (event: Electron.IpcMainInvokeEvent) => setupWin && event.sender === setupWin.webContents;
  ipcMain.handle("setup:get", async (event) => {
    if (!fromSetup(event)) return null;
    return {
      settings,
      saved: { claude: hasSecret("claude"), "gemini-api": hasSecret("gemini-api") }, // never the values
      keys: listKeys(), // names and the last four characters only
      providerKeys: { openrouter: hasProviderKey("openrouter"), cohere: hasProviderKey("cohere"), claude: hasSecret("claude"), gemini: listKeys().length > 0 },
      listen: { installed: listenInstalled(), state: listenState(), how: listenerHow() },
      status: await brainStatus(),
      firstRun: isFirstRun(),
      autostart: autostartOn(),
      features: features(),
      shortcuts: shortcutsText(),
      paths: { chats: CHATS_DIR, logs: join(CACHE_DIR, "logs"), cache: CACHE_DIR },
    };
  });
  ipcMain.handle("setup:provider-key", (event, id: unknown, value: unknown) => (fromSetup(event) ? { error: id === "claude" && typeof value === "string" && value.trim() ? saveSecret("claude", value) : saveProviderKey(id, value) } : { error: "Bad request." }));
  // the dashboard window (companion-dashboard.ts): the event log, the ledger's live state and OpenRouter's own spend figure
  const fromDash = (event: Electron.IpcMainInvokeEvent) => dashWin && event.sender === dashWin.webContents;
  const eventsFile = join(CACHE_DIR, "events.jsonl");
  ipcMain.handle("dash:get", async (event, days: unknown) => {
    if (!fromDash(event)) return null;
    const range = [1, 7, 30, 0].includes(Number(days)) ? Number(days) : 7;
    let text = "";
    try { text = readFileSync(eventsFile, "utf8"); } catch {}
    const agg = aggregate(parseEvents(text), range);
    type Row = { cool_until?: number; last_error?: string };
    let f: { prov?: Record<string, Row>; day?: string; spend?: Parameters<typeof spendState>[0]["spend"] } = {};
    try { f = JSON.parse(readFileSync(join(CACHE_DIR, "usage.json"), "utf8")); } catch {}
    const now = Date.now() / 1000;
    const labels: Record<string, string> = Object.fromEntries(settings.providers.map((p) => [p.id, PROVIDER_LABELS[p.id] ?? p.id]));
    const providers = settings.providers.map((p) => ({ id: p.id, label: labels[p.id], enabled: p.enabled, model: p.model, hasKey: hasProviderKey(p.id),
      cooling: Math.max(0, Math.round((f.prov?.[p.id]?.cool_until ?? 0) - now)), lastError: f.prov?.[p.id]?.last_error ?? "",
      spend: spendState(f, p), local: p.id === "ollama" }));
    let openrouter: { usageUsd?: number | undefined; dailyUsd?: number | undefined; limitUsd?: number | null | undefined; remainingUsd?: number | null } | null = null;
    const key = readProviderKey("openrouter");
    if (key && settings.providers.some((p) => p.id === "openrouter")) {
      try {
        const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(8000) });
        if (r.ok) { const d = ((await r.json()) as { data?: Record<string, number | null> }).data ?? {}; openrouter = { usageUsd: d.usage ?? undefined, dailyUsd: d.usage_daily ?? undefined, limitUsd: d.limit, remainingUsd: d.limit_remaining ?? null }; }
      } catch {}
    }
    return { agg, providers, advice: advice(agg, labels), openrouter, gemini: readUsage(), backend: settings.backend, hasEvents: text.length > 0 };
  });
  // management from the dashboard: on/off and order of the providers (keys stay in Settings)
  ipcMain.handle("dash:providers", (event, ids: unknown, off: unknown) => {
    if (!fromDash(event) || !Array.isArray(ids) || !Array.isArray(off)) return { error: "Bad request." };
    const by = new Map<string, (typeof settings.providers)[number]>(settings.providers.map((p) => [p.id, p]));
    const next = ids.filter((i): i is string => typeof i === "string" && by.has(i)).map((i) => ({ ...by.get(i)!, enabled: !off.includes(i) }));
    if (next.length !== by.size) return { error: "Bad request." };
    if (!next.some((p) => p.enabled)) return { error: "Keep at least one provider on." };
    applySettings({ ...settings, providers: next });
    return { ok: true };
  });
  // past chats: read straight from the chat files, so private details stay as the placeholders they are saved with
  ipcMain.handle("dash:chats", (event) => {
    if (!fromDash(event)) return null;
    const rows: NonNullable<ReturnType<typeof chatRow>>[] = [];
    try {
      for (const n of readdirSync(CHATS_DIR).filter((f) => f.endsWith(".json")).slice(-300)) {
        try { const r = chatRow(n.slice(0, -5), JSON.parse(readFileSync(join(CHATS_DIR, n), "utf8")), statSync(join(CHATS_DIR, n)).mtimeMs); if (r) rows.push(r); } catch {}
      }
    } catch {}
    return rows.sort((a, b) => b.updated - a.updated);
  });
  ipcMain.handle("dash:chat", async (event, op: unknown, id: unknown) => {
    if (!fromDash(event) || !safeChatId(id)) return { error: "Bad request." };
    if (op === "delete") {
      const res = (await request({ delete_chat: id })) as { deleted?: boolean };
      return res.deleted ? { ok: true } : { error: "Could not delete that chat." };
    }
    if (op === "export") {
      let chat: Parameters<typeof chatMarkdown>[0];
      try { chat = JSON.parse(readFileSync(join(CHATS_DIR, id + ".json"), "utf8")); } catch { return { error: "That chat is gone." }; }
      const r = await dialog.showSaveDialog(dashWin!, { defaultPath: id + ".md", filters: [{ name: "Markdown", extensions: ["md"] }] });
      if (r.canceled || !r.filePath) return { ok: true };
      writeFileSync(r.filePath, chatMarkdown(chat, settings.name));
      return { ok: true, message: "Saved." };
    }
    return { error: "Bad request." };
  });
  ipcMain.handle("dash:day", (event) => (fromDash(event) ? day.view() : null));
  ipcMain.handle("dash:day-edit", (event, op: unknown, arg: unknown) => (fromDash(event) ? day.edit(op, arg) : { error: "Bad request." }));
  // where the disk space goes (sizes only; nothing is read for content)
  ipcMain.handle("dash:storage", async (event) => {
    if (!fromDash(event)) return null;
    const parts: [string, string, string, string][] = [ // [label, path, what it is, may be cleared here]
      ["Chats", CHATS_DIR, "Your saved conversations.", "chats"],
      ["My day", dayFile(), "Deadlines, focus sessions and flashcards. Edit them in the My day tab.", ""],
      ["Feedback", FEEDBACK_DIR, "Feedback you sent from the chat.", ""],
      ["Voice model", join(CHATS_DIR, "..", "listen"), "The local wake-word and speech model. Reinstall to restore it.", ""],
      ["Notes copy", join(CACHE_DIR, "vault"), "A private copy of your notes, rebuilt when needed.", "cache"],
      ["Logs", LOGS_DIR, "What the companion did (no questions or answers).", "cache"],
      ["Request history", eventsFile, "The dashboard's numbers.", "history"],
      ["Brain sign-ins", CACHE_DIR, "Sessions of agy, Claude Code and Codex. Clearing these signs you out, so they are not cleared here.", ""],
    ];
    const rows = [];
    for (const [label, path, what, clear] of parts) rows.push({ label, path, what, clear, bytes: label === "Brain sign-ins" ? (await Promise.all(["agy-home", "claude-home", "codex-home", "codex-work"].map((d) => walkSize(join(CACHE_DIR, d))))).reduce((a, b) => a + b, 0) : await walkSize(path) });
    return rows;
  });
  ipcMain.handle("dash:action", async (event, name: unknown, arg: unknown) => {
    if (!fromDash(event)) return null;
    if (name === "settings") { openSetup(); return { ok: true }; }
    if (name === "open-folder") { const ok: Record<string, string> = { Chats: CHATS_DIR, Logs: LOGS_DIR, Feedback: FEEDBACK_DIR }; const d = typeof arg === "string" ? ok[arg] : undefined; if (d) { mkdirSync(d, { recursive: true, mode: 0o700 }); void shell.openPath(d); } return { ok: true }; }
    if (name === "clear-cache") return clearData("cache");
    if (name === "delete-chats") return clearData("chats");
    if (name === "reset") { try { unlinkSync(eventsFile); } catch {} return { ok: true }; }
    if (name === "export") {
      const r = await dialog.showSaveDialog(dashWin!, { defaultPath: "dom-usage.csv", filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (r.canceled || !r.filePath) return { ok: true };
      let text = "";
      try { text = readFileSync(eventsFile, "utf8"); } catch {}
      const csv = ["time,provider,model,ok,ms,tokens_in,tokens_out,task,backup,error_class,error"].concat(parseEvents(text).map((e) =>
        [new Date(e.t * 1000).toISOString(), e.id, e.model ?? "", e.ok, e.ms ?? "", e.i ?? "", e.o ?? "", e.task ?? "", e.fb ?? "", e.cls ?? "", JSON.stringify(e.msg ?? "")].join(","))).join("\n");
      writeFileSync(r.filePath, csv + "\n");
      return { ok: true, message: "Saved." };
    }
    return null;
  });
  const fromHome = (event: Electron.IpcMainInvokeEvent) => homeWin && event.sender === homeWin.webContents;
  ipcMain.handle("home:get", (event) => (fromHome(event) ? homeState() : null));
  ipcMain.handle("home:power", (event, want: unknown) => { if (fromHome(event) && typeof want === "boolean") setOn(want); });
  ipcMain.handle("home:autostart", (event, want: unknown) => { if (fromHome(event) && typeof want === "boolean") { setAutostart(want); pushHome(); } });
  ipcMain.handle("home:go", (event, what: unknown) => {
    if (!fromHome(event)) return;
    if (what === "chat") { if (!on) setOn(true); openInput(); } else if (what === "settings") openSetup(); else if (what === "dashboard") openDashboard(); else if (what === "quit") app.quit();
  });
  ipcMain.handle("setup:action", async (event, name: unknown) => {
    if (!fromSetup(event)) return null;
    switch (name) {
      case "install-shortcuts": return installShortcuts();
      case "open-dashboard": openDashboard(); return { ok: true };
      case "open-chats": mkdirSync(CHATS_DIR, { recursive: true, mode: 0o700 }); return shell.openPath(CHATS_DIR).then((e) => (e ? { error: e } : { ok: true }));
      case "open-logs": mkdirSync(join(CACHE_DIR, "logs"), { recursive: true, mode: 0o700 }); return shell.openPath(join(CACHE_DIR, "logs")).then((e) => (e ? { error: e } : { ok: true }));
      case "delete-chats": return clearData("chats");
      case "clear-cache": return clearData("cache");
      case "free-memory": send({ sleep: true }); return { ok: true, message: "Model stopped; it starts again on the next question." };
      case "restart-brain": stopBrain(); startBrain(); return { ok: true, message: "Brain restarted." };
      case "corner":
        settings = { ...settings, pos: null };
        saveSettings(settings);
        if (on) { win?.destroy(); createWindow(); }
        return { ok: true, message: "Dom is back in the bottom-right corner." };
      default: return { error: "Unknown action." };
    }
  });
  ipcMain.handle("setup:grants", (event, op: unknown, key: unknown) => {
    if (!fromSetup(event)) return [];
    if (op === "revoke" && typeof key === "string") revoke(key);
    return listGrants();
  });
  // named Gemini keys: the page sends names and ids, a new key goes in once and is never read back
  ipcMain.handle("setup:keys", async (event, op: unknown, a: unknown, b: unknown) => {
    if (!fromSetup(event)) return null;
    let error: string | null = null;
    let models: unknown;
    switch (op) {
      case "add": { const r = addKey(a, b); if ("error" in r) error = r.error; break; }
      case "rename": error = renameKey(a, b); break;
      case "update": error = updateKey(a, b); break;
      case "remove":
        if (!removeKey(a)) error = "No such key.";
        else applySettings({ ...settings, models: settings.models.filter((m) => m.keyId !== a) }); // its models leave the order
        break;
      case "models": {
        if (typeof a !== "string") return { error: "No such key." };
        const r = await fetchModels(a);
        if ("error" in r) error = r.error; else models = r.models;
        break;
      }
      default: error = "Unknown request.";
    }
    if (!error && (op === "add" || op === "update")) send({ config: brainConfig() }); // the running brain uses the new key now
    return error ? { error } : { ok: true, keys: listKeys(), models, order: settings.models };
  });
  ipcMain.handle("setup:browse", async (event) => {
    if (!fromSetup(event)) return null;
    const r = await dialog.showOpenDialog(setupWin!, { properties: ["openDirectory"], defaultPath: settings.vault });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("setup:save", async (event, raw: unknown, secret: unknown) => {
    if (!fromSetup(event) || typeof raw !== "object" || !raw) return { error: "Bad request." };
    const r = raw as Partial<Settings>;
    const backend: Backend = r.backend === "claude" || r.backend === "gemini-api" || r.backend === "multi" ? r.backend : "agy";
    if (typeof secret === "string" && secret.trim()) {
      if (secret.length > 4096) return { error: "That key is too long." };
      const err = saveSecret(backend, secret);
      if (err) return { error: err };
    }
    if (backend === "multi" && !cleanProviders(r.providers).some((p) => p.enabled)) return { error: "Turn on at least one provider." };
    if (backend !== "agy" && !hasSecret(backend)) {
      return { error: backend === "claude" ? "Paste the token from `claude setup-token` first." : "Paste your Gemini API key first." };
    }
    // the name must be a word the local recogniser knows, else it could never be heard
    let wakeOk = false, wakeNames = settings.wakeNames, note = "";
    if (r.wake === true && listenInstalled()) {
      const asked = cleanNames(`${cleanName(r.name)}, ${String(r.wakeNames ?? "")}`), usable = await usableNames(asked);
      if (!usable.length) return { error: `“${asked.join(", ") || "(nothing)"}” is not a word the speech model knows, so it could never be heard. Try another spelling in "Also answer to".` };
      wakeOk = true;
      wakeNames = usable.filter((n) => n !== cleanNames(cleanName(r.name))[0]).join(", ");
      if (usable.length < asked.length) note = `Not heard by the model, so left out: ${asked.filter((n) => !usable.includes(n)).join(", ")}.`;
    } else if (r.wake === true) return { error: `The local listener is not installed yet: ${listenerHow()}` };
    else wakeNames = cleanNames(r.wakeNames).join(", ");
    applySettings({
      backend,
      model: typeof r.model === "string" ? r.model.trim().slice(0, 100) : "",
      vault: vaultChoice(r.vault),
      useNotes: r.useNotes !== false,
      reactClaude: r.reactClaude === true,
      roam: r.roam !== false,
      water: r.water !== false,
      pointer: r.pointer !== false,
      wakeStrict: r.wakeStrict !== false,
      voiceAuto: r.voiceAuto === true,
      pos: settings.pos,
      activity: r.activity === "calm" || r.activity === "lively" ? r.activity : "normal",
      chatDays: [-1, 0, 7, 30, 90, 365].includes(Number(r.chatDays)) ? Number(r.chatDays) : 30,
      models: cleanModels(r.models),
      providers: cleanProviders(r.providers),
      batterySaver: r.batterySaver !== false,
      wake: wakeOk,
      wakeNames: wakeNames,
      name: cleanName(r.name),
      permission: settings.permission,
      textSize: r.textSize === "large" || r.textSize === "larger" ? r.textSize : "normal",
      dailyLimit: Math.max(0, Math.min(1_000_000, Math.floor(Number(r.dailyLimit)) || 0)),
    });
    const auto = (raw as { autostart?: unknown }).autostart;
    if (typeof auto === "boolean" && auto !== autostartOn()) setAutostart(auto);
    return { ok: true, note };
  });
  ipcMain.handle("setup:calibrate", async (event, raw: unknown) => {
    if (!fromSetup(event)) return null;
    if (!features().wakeWord) return { error: "The wake word is not available on this system yet." };
    if (!listenInstalled()) return { error: "The local listener is not installed yet." };
    const asked = cleanNames(raw), usable = await usableNames(asked);
    if (!usable.length) return { error: `“${asked.join(", ") || "(nothing)"}” is not a word the speech model knows, so it could never be heard. Try another spelling.` };
    stopListening(); // the microphone is needed for the test
    try { return await calibrate(usable); } finally { syncListener(); }
  });
  ipcMain.handle("setup:test", async (event) => {
    if (!fromSetup(event)) return null;
    if (busy) return { error: "Busy with a question; try again in a moment." };
    const t = Date.now();
    busy = true;
    try {
      // a one-off: no screenshot, no chat in or out (the pending screenshot stays for the next real question)
      const reply = (await request({ question: "Reply with exactly: ready", ephemeral: true })) as { answer?: string; error?: string };
      return { ...reply, seconds: (Date.now() - t) / 1000 };
    } finally {
      busy = false;
      buildMenu();
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // companion.sh flags (the GNOME shortcuts run these): --toggle-talk, --speak, --screen, --control, --setup
  runFlagsAtStart = (argv) => argv.some((a) => /^--(toggle-talk|speak|screen|control)$/.test(a)) && runFlags(argv);
  if (OS === "win32" && !app.isPackaged) app.setAppUserModelId(process.execPath); // lets notifications show when started from a shortcut
  const runFlags = (argv: string[]) => {
    if (argv.includes("--control")) toggleScreenMode();
    else if (argv.includes("--speak")) sendCommand("speak");
    else if (argv.includes("--screen")) sendCommand("screenshot");
    else if (argv.includes("--toggle-talk")) openInput();
    else openHome();
  };
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--setup")) return openSetup();
    if (on) return runFlags(argv);
    setOn(true); // starting it again while asleep wakes it
    win?.webContents.once("did-finish-load", () => runFlags(argv));
  });
  // macOS: opening Dom again (Applications, Spotlight, Launchpad) arrives here, not as a second instance
  app.on("activate", () => {
    if (!tray) return; // still starting
    if (setupWin) return openSetup();
    if (!on) setOn(true);
    openHome();
  });
  app.on("window-all-closed", () => {}); // the tray keeps the app alive
  app.on("before-quit", () => (quitting = true));
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    if (settings.chatDays === -1) send({ forget_at_exit: true });
    forgetChats();
    stopListening();
    watch.stop();
    void day.stop(); // ends a focus session: notifications come back
    abortAct();
    batch?.stop(); // a folder run saves its place and ends (Sleep or Quit)
    void setScreenMode(false);
    stopWatch?.();
    if (speaker) speak("");
    stopBrain(true);
  });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => app.quit());
  registerIpc();
  app.whenReady().then(() => {
    if (isFirstRun() || process.argv.includes("--setup")) {
      if (!tray) {
        tray = new Tray(trayIcon(true));
        buildMenu();
      }
      openSetup(); // the mascot starts when setup closes
    } else {
      startCompanion();
    }
  });
}
