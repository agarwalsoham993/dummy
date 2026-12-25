// "Do it": form filling in Dom's own browser window, and screen control through the RemoteDesktop portal.
// The model plans once, from placeholders only (pii/brain.py fills the values locally). Every step is then
// shown on a card in the mascot window and runs only after the user clicks Approve for that exact step.
// A deny or a 2-minute silence stops the whole plan. Nothing that happens afterwards goes back to the model.
import { PY, OS, accessPlan, type OS as Os } from "./platform.js";
import { BrowserWindow, desktopCapturer, ipcMain, screen, shell, systemPreferences } from "electron";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import * as browser from "./browser/window.js";
import { log as writeLog, newRid } from "./companion-log.js";
import { allow, grantKey, isAllowed, noteApproval, shouldOffer } from "./companion-grants.js";
import { shrinkImage, thumbOf, sameScreen, cropAt, type Crop } from "./companion-image.js";
import { showPointer, hidePointer } from "./companion-pointer.js";
import { matchInstant, type LastScroll } from "./companion-instant.js";

const scripts = join(import.meta.dirname, "..", "scripts");
const APPROVE_WAIT = 120_000;

// timings and counts only (never values, page text or the request), to find where a slow "Do it" spends its time
let currentRid: string | undefined; // the request being acted on: every event it logs carries it
function log(event: string, fields: Record<string, unknown> = {}) {
  writeLog("act", event, fields, currentRid);
}
const secs = (t: number) => ((Date.now() - t) / 1000).toFixed(1);

type Step = { do: "fill" | "click" | "type" | "key" | "scroll" | "launch" | "chord"; ref?: number; keys?: string[]; instant?: boolean; value?: string; x?: number; y?: number;
  what?: string; text?: string; name?: string; personal?: boolean; amount?: number; app?: string; id?: string };
type Plan = { say?: string; answer?: string; actions?: Step[]; skipped?: string[]; error?: string; more?: boolean };
/** One line of the chat's work log: what is being done, and whether it worked. */
export type Progress = { id: string; text: string; state: "run" | "ok" | "fail" | "info" };
const MAX_PASSES = 8; // screen: plan what is visible, scroll, look again; a long form ends well before this
export type ActContext = {
  request: (msg: object) => Promise<unknown>; // the brain, one request at a time
  mascot: () => BrowserWindow | null;
  progress?: (e: Progress) => void; // shown in the chat as it happens: every look, plan and step, and what went wrong
};

// ---------- approval cards ----------

type Decision = "yes" | "no" | "all" | "always";

// How a plan is approved. "manual": a card for every step. "plan": one overview card, then Approve all or step by
// step. "auto": no overview, steps run by themselves. No mode skips the card of a risky step (submit, Return, Send...).
export type Permission = "manual" | "plan" | "auto";
let permission: Permission = "plan";
export function setPermission(p: unknown) {
  permission = p === "manual" || p === "auto" ? p : "plan";
}
let waiting: { id: string; finish: (d: Decision) => void } | null = null;

// One card. The overview card lists the whole plan: "all" runs it (steps that may submit still ask), "yes" goes
// step by step, "no" cancels. A step card: "yes" or "no".
// `shots`: cut-outs of the real screenshot where the clicks land. On the screen the label is only the AI's word for a
// button, so this is what the person decides on.
function approve(mascot: BrowserWindow | null, text: string, overview = false, offer = "", shots: (Crop & { label: string })[] = []): Promise<Decision> {
  if (!mascot) return Promise.resolve("no");
  const id = randomUUID(); // the page can only answer the card it was shown
  mascot.showInactive();
  mascot.webContents.send("act-card", id, text, { overview, offer, shots });
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish("no"), APPROVE_WAIT);
    const finish = (yes: Decision) => {
      clearTimeout(timer);
      waiting = null;
      if (!mascot.isDestroyed()) mascot.webContents.send("act-card", null, "");
      resolve(yes);
    };
    waiting = { id, finish };
  });
}

/** What the card says before Control turns on, whichever way it was asked for (button, tray, shortcut, --control). */
export const controlCard = (mode: Permission, os: Os = OS) => "Take control of your screen: click, type and scroll in your apps, until you turn Control off.\n" +
  "⚠ Each request then sends a picture of your whole screen to your AI provider as it is: personal details in it are not hidden." +
  (mode === "auto" ? "\n⚠ Permission mode is Auto: typing, scrolling and opening apps run without a card. Clicks on your screen ask once per look, with a picture of each spot." : "") +
  (os === "linux" ? "\nGNOME asks next: turn on “Allow remote interaction” and click Share." : "");

/** One approval card, for actions that are not part of a plan (a local command in "Ask for each step" mode). */
export const askApproval = (mascot: BrowserWindow | null, text: string) => approve(mascot, text);

export function registerAct(mascot: () => BrowserWindow | null) {
  ipcMain.on("companion:act-decide", (event, id: unknown, yes: unknown) => {
    const win = mascot();
    if (waiting && win && event.sender === win.webContents && id === waiting.id) {
      waiting.finish(yes === "all" ? "all" : yes === "always" ? "always" : yes === true ? "yes" : "no");
    }
  });
}

export function cancelAct() {
  waiting?.finish("no");
}

// Sleep or Quit: the running plan must not do anything more, even after "Approve all" (no card is waiting then).
// Every effect checks the generation it started under.
let actGen = 0;
// screen helpers currently running: an abort also cancels a command already in flight (a long text being typed)
const activeRemotes = new Set<{ cancel: () => void }>();
export function abortAct() {
  actGen++;
  waiting?.finish("no");
  for (const r of activeRemotes) r.cancel();
}

// ---------- Dom's browser: dummy's embedded browser, hosted in a window of its own ----------

let pageWin: BrowserWindow | null = null;
export function closePageWindow(): Promise<void> { // tests: back to "no page open"
  const w = pageWin;
  return w ? new Promise((r) => { w.once("closed", () => r()); w.close(); }) : Promise.resolve();
}

function browserWindow() {
  if (pageWin) return pageWin;
  const w = new BrowserWindow({ width: 1100, height: 800, title: "Dom's browser", autoHideMenuBar: true });
  pageWin = w;
  browser.setHostWindow(w);
  const fit = () => {
    const [width = 0, height = 0] = w.getContentSize();
    browser.setBounds({ x: 0, y: 0, width, height });
  };
  w.on("resize", fit);
  fit();
  w.on("closed", () => {
    browser.setHostWindow(null);
    browser.close();
    pageWin = null;
  });
  return w;
}

// what the page says about a field; runs in the page with `this` = the element
const FIELD_INFO = `function () {
  const a = (n) => (this.getAttribute && this.getAttribute(n)) || "";
  const labels = this.labels ? [...this.labels].map((l) => l.textContent).join(" ") : "";
  return { type: String(this.type || "").toLowerCase(),
    hint: [a("name"), a("id"), a("autocomplete"), a("aria-label"), a("placeholder"), labels].join(" ") };
}`;

// Dropdowns, dates and checkboxes are set in code (typing keys into them does not work); text fields are
// cleared and then typed into. Returns "" when done, "type" when the caller should type, or a reason.
const SET_VALUE = `function (v) {
  const fire = () => { this.dispatchEvent(new Event("input", { bubbles: true }));
    this.dispatchEvent(new Event("change", { bubbles: true })); return ""; };
  if (this.tagName === "SELECT") {
    const want = v.trim().toLowerCase(), opts = [...this.options];
    const o = opts.find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want)
      || opts.find((o) => o.text.trim().toLowerCase().startsWith(want));
    if (!o) return "no option matches";
    this.value = o.value;
    return fire();
  }
  if (this.type === "checkbox" || this.type === "radio") {
    if (this.checked !== /^(true|yes|on|1|checked)$/i.test(v.trim())) this.click();
    return "";
  }
  if (["date", "month", "week", "time", "datetime-local", "color", "range"].includes(this.type)) {
    this.value = v;
    return this.value === v ? fire() : "the field did not take that value";
  }
  if ("value" in this) this.value = "";
  return "type";
}`;

/** Fields the companion never types into, whatever the plan says. Exported for the test. */
export function secretField(info: { type: string; hint: string }) {
  return info.type === "password" || /\bcc-|password|one-time-code/i.test(info.hint) ||
    /pass(word|code)?\b|cvv|cvc|\bcsc\b|card.?(num|no)|iban|\botp\b|\btotp\b|\bpin\b(?!\s*code)|one.?time|verification|security.?code|auth(entication)?.?code|\b2fa\b|\bmfa\b|recovery.?code/i.test(info.hint);
}

const SUBMITS = /submit|send|pay|buy|order|sign ?(up|in)|log ?in|register|confirm|place|apply|save|post|delete|continue|next|finish|checkout|subscribe|book|donate|add to (cart|bag)/i;
// clicks that hand something over: share data, allow access, join two devices, install or remove. A card in every mode.
const HANDS_OVER = /\b(share|sharing|publish|upload|transfer|allow|authori[sz]e|grant|accept|agree|consent|trust|pair|connect|link (a |this )?(device|account)|install|uninstall|remove|erase|reset|invite|call|join|enable|turn on|go live|start (recording|streaming))\b/i;
// on the screen the label is the model's own words, so one that says nothing cannot show the click is harmless
const VAGUE = /^\W*((the|a|an|this|that|small|big|round|blue|green|red|white|black|grey|gray|orange|yellow|purple|paper|plane|airplane|arrow|icon|button|image|symbol|link|ok|okay|yes)\W*)*$/i;
/** Why a click with this label needs its own card, or null. `seen`: the label was read from the page, not written by the model. */
export function clickRisk(label: string, seen: boolean): { code: string; text: string } | null {
  const lab = label.trim(), short = lab.slice(0, 40);
  if (SUBMITS.test(lab)) return { code: "submit-label", text: `The button “${short}” may submit or send.` };
  if (HANDS_OVER.test(lab)) return { code: "hand-over", text: `“${short}” may share something, give access or change what is installed.` };
  if (!seen && VAGUE.test(lab)) return { code: "vague-click", text: `“${short || "no name"}” does not say what this button does.` };
  return null;
}

// runs in the page with `this` = the element: does clicking it submit a form, whatever its label says?
// (a <button> inside a form submits by default; so do input[type=submit|image])
const SUBMIT_CHECK = `function () {
  const t = String(this.type || "").toLowerCase();
  if (this.tagName === "INPUT") return t === "submit" || t === "image";
  return this.tagName === "BUTTON" && t === "submit" && Boolean(this.form);
}`;

// Like SUBMIT_CHECK but says where it goes: a GET form that is a search (role=search, a search box) with no password
// field is just navigation, a POST (or anything else) is a submission. Runs in the page, `this` = the element.
const SUBMIT_INFO = `function () {
  const t = String(this.type || "").toLowerCase();
  const submits = this.tagName === "INPUT" ? (t === "submit" || t === "image") : (this.tagName === "BUTTON" && t === "submit" && Boolean(this.form));
  if (!submits) return { submits: false };
  const f = this.form;
  const method = String(this.formMethod || (f && f.method) || "get").toLowerCase();
  const search = Boolean(f && (f.getAttribute("role") === "search" || f.closest("[role=search]") || f.querySelector("input[type=search], [role=searchbox]")));
  const secret = Boolean(f && f.querySelector("input[type=password]"));
  let host = "";
  try { host = new URL(this.formAction || (f && f.action) || location.href, location.href).host; } catch {}
  return { submits: true, method, search, secret, host };
}`;
type SubmitInfo = { submits: boolean; method?: string; search?: boolean; secret?: boolean; host?: string };
// a button that clearly sends, pays or deletes is never "just a search", whatever form it sits in
const STRONG = /send|pay|buy|order|delete|confirm|subscribe|donate|book|post|register|sign ?(up|in)|log ?in|checkout/i;
/** A submit control that only navigates: a GET search form, nothing personal typed into the page, not a strong label. */
export function safeSearch(info: SubmitInfo, label: string, personalTyped: boolean) {
  return Boolean(info.submits && info.method === "get" && info.search && !info.secret && !personalTyped && !STRONG.test(label));
}

// Enter on the screen: a search or a navigation is not a send. Local evidence only: the user's own words ask for it,
// the field is not a message box, nothing personal was typed, and the app is not a chat app.
const SEARCH_ASK = /\b(search|find|look ?up|google|play|go to|navigate|browse|show me|watch|listen)\b/i;
const SEND_ASK = /\b(send|submit|post|reply|publish|pay|buy|order|book|confirm|checkout|subscribe|message|email|tweet|comment)\b/i;
const COMPOSE = /message|reply|comment|chat|compose|email|mail|post|tweet|write|caption|description|review|bio/i;
const SEARCHY = /search|find|look ?up|query|filter|address|url|location|omnibox|go to/i;
const CHAT_APPS = /\b(slack|discord|telegram|whatsapp|teams|messenger|signal|skype|zoom chat|gmail|outlook|thunderbird)\b/i;
export function returnVerdict(request: string, fieldLabel: string | undefined, typedPersonal: boolean): "search" | "compose" | "unknown" {
  const label = fieldLabel ?? "";
  if (COMPOSE.test(label) || SEND_ASK.test(request) || CHAT_APPS.test(request) || typedPersonal) return "compose";
  // the user's own words must ask for a search or navigation: a field label is text the model wrote, so it can only
  // make this stricter, never skip the card on its own
  return SEARCH_ASK.test(request) ? "search" : "unknown";
}

// tests only: the app ids "launched" instead of started
export const fakeLaunched: string[] = [];
/** What starting an installed app means on each OS. The id comes from pii/desk_apps.py's own list; it is checked again here. */
export function launchPlan(id: string, os: Os = OS): { cmd: string; args: string[] } | { open: string } | null {
  if (os === "linux") return /^[\w.+-]{1,120}\.desktop$/.test(id) ? { cmd: "gtk-launch", args: [id.replace(/\.desktop$/, "")] } : null;
  if (os === "darwin") return /^[^\-/\\\x00-\x1f][^/\\\x00-\x1f]{0,118}\.app$/u.test(id) ? { cmd: "open", args: ["-a", id] } : null;
  if (!/^[^\\\x00-\x1f:*?"<>|]{1,200}\.lnk$/u.test(id) || id.includes("..") || id.startsWith("/")) return null;
  const menu = ["PROGRAMDATA", "APPDATA"].map((v) => process.env[v]).filter(Boolean).map((d) => join(d!, "Microsoft", "Windows", "Start Menu", "Programs", id));
  const found = menu.find((p) => existsSync(p));
  return found ? { open: found } : null;
}
export function launchApp(id: string): Promise<void> {
  const plan = launchPlan(id);
  if (!plan) return Promise.reject(new Error("not an application id"));
  if (FAKE_SCREEN) return Promise.resolve(void fakeLaunched.push(id));
  if ("open" in plan) return shell.openPath(plan.open).then((e) => { if (e) throw new Error("could not open it"); });
  return new Promise((resolve, reject) => {
    execFile(plan.cmd, plan.args, { timeout: 20_000 }, (err) => (err ? reject(new Error("could not open it")) : resolve()));
  });
}

// ---------- screen control helper (electron/scripts/remote.py) ----------

// tests only (scripts/companion-act-smoke.mjs): stand-ins for GNOME's screenshot and remote-control portals
const FAKE_SCREEN = process.env.COMPANION_FAKE_SCREEN === "1";
export const fakeSent: object[] = [];
export const fakeStats = { starts: 0, closes: 0, kills: 0 };
// test-only hooks: onStart runs when a screen helper is created, onSend before each effect, beforePageEffect (awaited)
// before each browser effect, so a test can put a Sleep at exactly those moments
export const fakeHooks: { onStart?: () => void; onSend?: (msg: object) => void; beforePageEffect?: (step: object) => unknown;
  duringHelper?: (at: string) => void; beforeResume?: () => unknown; afterOpen?: () => void; afterScroll?: (run: <T>(fn: string) => Promise<T>) => unknown; onScreenshot?: () => void; shot?: () => { mime: string; data: string }; promptMs?: number } = {};

function startRemote(onExit?: () => void) {
  if (FAKE_SCREEN) {
    fakeStats.starts++;
    fakeHooks.onStart?.();
    let settle: (v: { error: string }) => void = () => {};
    const ready = new Promise<{ ok?: true; ready?: true; error?: string }>((r) => { settle = r; setTimeout(() => r({ ready: true }), fakeHooks.promptMs ?? 60); }); // like GNOME's dialog: not instant
    return { ready,
      send: async (msg: object) => (fakeHooks.onSend?.(msg), fakeSent.push(msg), { ok: true } as { ok?: true; error?: string }),
      cancel: () => {},
      kill: () => { fakeStats.kills++; settle({ error: "screen control stopped" }); }, // a killed helper ends its prompt
      close: () => { fakeStats.closes++; onExit?.(); } };
  }
  if (OS === "darwin") { // posting clicks and keys needs Accessibility: ask macOS, and say where to allow it if it is not yet
    const plan = accessPlan(OS, "accessibility", systemPreferences.isTrustedAccessibilityClient(true) ? "granted" : "denied");
    if (plan.act === "settings") {
      void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?" + plan.pane);
      const no = { error: plan.message! };
      return { ready: Promise.resolve(no as { ok?: true; ready?: true; error?: string }), send: async (_: object) => no as { ok?: true; error?: string }, cancel: () => {}, kill: () => {}, close: () => { onExit?.(); } };
    }
  }
  const proc = spawn(PY, ["-I", join(scripts, "remote.py")], { stdio: ["pipe", "pipe", "ignore"] });
  const handle = { cancel: () => { try { proc.stdin.write('{"cancel": true}\n'); } catch {} } };
  // the helper reads no commands while GNOME's permission prompt is open: only ending it dismisses the prompt
  const kill = () => { try { proc.kill(); } catch {} };
  activeRemotes.add(handle);
  proc.on("exit", () => {
    activeRemotes.delete(handle);
    onExit?.();
  });
  proc.on("error", () => activeRemotes.delete(handle)); // python3 missing: no "exit" follows; next() reports "screen control stopped"
  proc.on("close", () => activeRemotes.delete(handle));
  proc.stdin.on("error", () => {}); // a helper that already exited: no uncaught EPIPE
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const r = await lines.next();
    if (r.done) throw new Error("screen control stopped");
    return JSON.parse(r.value) as { ok?: true; ready?: true; error?: string };
  };
  return {
    ready: next(),
    send: (msg: object) => {
      proc.stdin.write(JSON.stringify(msg) + "\n");
      return next();
    },
    cancel: handle.cancel,
    kill,
    close: () => proc.stdin.end(), // the portal session ends with the process
  };
}

function fullScreenshot(mascot: BrowserWindow | null, width?: number): Promise<{ mime: string; data: string }> {
  if (FAKE_SCREEN) {
    fakeHooks.onScreenshot?.();
    return Promise.resolve(fakeHooks.shot?.() ?? { mime: "image/png", data: "iVBORw0KGgo=" });
  }
  mascot?.hide(); // not in the picture
  if (OS === "darwin") return macScreenshot(mascot, width); // no GNOME portal on a Mac: Electron's own capture of the main display
  return new Promise((resolve, reject) =>
    execFile(PY, ["-I", join(scripts, "screenshot.py"), "--full"], { timeout: 60_000 }, (err, out) => {
      if (mascot && !mascot.isDestroyed()) mascot.showInactive(); // it may have been destroyed meanwhile (Sleep)
      const path = out.trim();
      if (err || !path) return reject(new Error("Screenshot failed or was refused."));
      try {
        resolve(shrinkImage(readFileSync(path), width));
      } catch (e) {
        reject(new Error("Could not read the screenshot.")); // never leave the caller waiting
      } finally {
        try { unlinkSync(path); } catch {}
      }
    }));
}

let screenAsked = false; // macOS shows its own prompt once: only after that is Settings the right place to send the user
/** macOS: may Dom see the screen? null = yes, else what to tell the user. macOS cannot be asked "was this ever asked?", and Dom is not even
 *  listed in Settings until it has asked, so the first refusal asks (Electron's capture shows the prompt) and only a later one opens the pane. */
export async function askScreen(): Promise<string | null> {
  const plan = () => accessPlan(OS, "screen", OS === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : "granted");
  if (plan().act !== "settings") return null;
  const first = !screenAsked;
  screenAsked = true;
  await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => []);
  const now = plan();
  if (now.act !== "settings") return null;
  if (!first) void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?" + now.pane);
  return now.message!;
}

/** macOS: the main display (the one remote_mac.py clicks on), taken by Electron; asks for Screen Recording on first use. */
export async function macScreenshot(mascot: BrowserWindow | null, width?: number): Promise<{ mime: string; data: string }> {
  try {
    const refused = await askScreen();
    if (refused) throw new Error(refused);
    await new Promise((r) => setTimeout(r, 250)); // the mascot has finished hiding
    const d = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: d.size.width * d.scaleFactor, height: d.size.height * d.scaleFactor } });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("Screenshot failed or was refused.");
    return shrinkImage(src.thumbnail.toPNG(), width);
  } finally {
    if (mascot && !mascot.isDestroyed()) mascot.showInactive();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The engine's own fixed waiting (not the AI, not the user): each is a guess at "the screen has caught up", so they are
// named, short, and summed into the "done" log line (fixed_ms) to see what they cost.
const HIDE_MS = 120; // after the mascot's own "hide" event: the compositor needs a frame to drop it
const SCROLL_SETTLE_MS = 300; // a page needs a moment to repaint after a scroll
const LAUNCH_SETTLE_MS = 2000; // a launched app's window usually opens within this; if not, the next look shows it
const UNCHANGED_RETRY_MS = 700; // an unchanged look is checked once more after this, in case the screen was only slow
const LATER_SHOT_WIDTH = 1024; // a second look only has to show what changed: fewer pixels, fewer tokens

// ---------- control-screen mode: GNOME asks once when it is turned on; the session stays until it is turned off
// (or the user stops sharing from the top bar). Meanwhile every request acts on the screen. ----------
let lastScroll: LastScroll = null; // the last instant scroll that ran: "again" repeats it for a few seconds
let screenSession: ReturnType<typeof startRemote> | null = null;
let onScreenEnded: (() => void) | null = null;
// Starting waits for GNOME's dialog, so two quick requests must share one start (never two helpers), and "off"
// while it is starting closes the helper as soon as it is ready.
let screenStarting: Promise<{ on: boolean; error?: string }> | null = null;
let startingHelper: { kill: () => void } | null = null; // the helper whose permission prompt may be open
let stopAfterStart = false;
let screenReq = 0; // the newest request wins: a waiting "on" that a later request has overtaken does nothing

export async function setScreenMode(on: boolean, ended?: () => void): Promise<{ on: boolean; error?: string }> {
  const mine = ++screenReq;
  if (!on) {
    if (screenStarting) {
      stopAfterStart = true;
      startingHelper?.kill(); // GNOME's prompt closes with it: a later "on" starts a fresh helper and a fresh prompt
      await screenStarting;
    }
    const s = screenSession;
    screenSession = null;
    s?.close();
    log("screen-mode", { on: false });
    return { on: false };
  }
  if (screenSession) return { on: true };
  if (screenStarting) {
    if (!stopAfterStart) return screenStarting;
    await screenStarting; // a start that Sleep already cancelled must not answer a newer request: wait, then begin afresh
    if (mine !== screenReq) return { on: screenModeOn() }; // a newer request (an "off", say) came meanwhile: it decides
    return setScreenMode(true, ended);
  }
  stopAfterStart = false;
  const t = Date.now();
  const start = (async (): Promise<{ on: boolean; error?: string }> => {
    const s = startRemote(() => {
      if (screenSession !== s) return;
      screenSession = null; // stopped from GNOME's top bar, or the helper died
      log("screen-mode", { on: false, reason: "ended" });
      onScreenEnded?.();
    });
    startingHelper = s;
    const r = await s.ready.catch((e: Error) => ({ error: e.message }));
    if (startingHelper === s) startingHelper = null;
    if (r.error || stopAfterStart) {
      s.close();
      log("screen-mode", { on: false, error: Boolean(r.error), secs: secs(t) });
      return r.error ? { on: false, error: r.error } : { on: false };
    }
    screenSession = s;
    onScreenEnded = ended ?? null;
    log("screen-mode", { on: true, secs: secs(t) });
    return { on: true };
  })();
  screenStarting = start;
  const clear = () => { if (screenStarting === start) screenStarting = null; };
  start.then(clear, clear);
  return start;
}
export const screenModeOn = () => Boolean(screenSession);

// ---------- the plan ----------

/** The web address a request names: it then uses Dom's own browser, not the screen. */
export const urlIn = (text: string) => text.match(/https?:\/\/[^\s"'<>]+/)?.[0];

export async function act(text: string, ctx: ActContext): Promise<{ say: string; answer?: string; done: string[]; skipped: string[] } | { error: string }> {
  const t0 = Date.now();
  const rid = (currentRid = newRid());
  const gen = actGen; // taken before anything is awaited: a Sleep during the page open must stop the action too
  const url = urlIn(text);
  // started under Control: turning Control off (here or in GNOME's bar) ends the plan too, it never opens a helper of its own
  const session = url ? null : screenSession;
  const gone = () => gen !== actGen || (session !== null && screenSession !== session);
  const stopped = () => (gen !== actGen ? "Stopped: Dom went to sleep." : "Stopped: Control was turned off.");
  if (url) {
    browserWindow().show();
    await browser.open(url); // opening a page writes nothing: no card (as in dummy)
    log("page-open", { secs: secs(t0) });
    fakeHooks.afterOpen?.();
    if (gone()) return { say: "", done: [], skipped: [stopped()] };
  }
  // control-screen mode acts on the screen unless the request names a web address
  const onPage = !(screenSession && !url) &&
    Boolean(pageWin && browser.status().page && !browser.status().page!.url.startsWith("about:"));
  // the screenshot shows every monitor but the remote-control session targets one: the click positions would be
  // wrong. Refuse rather than click somewhere else.
  if (!onPage && !FAKE_SCREEN && screen.getAllDisplays().length > 1) {
    return { error: "Control screen works with one monitor for now: disconnect or mirror the others, then try again." };
  }
  let fields: { ref: number; role: string; name: string }[] = [];
  let nodeOf = new Map<number, number | undefined>(); // page: which DOM node each planned ref pointed at
  const done: string[] = [];
  const skipped: string[] = [];
  const filled: string[] = []; // screen: field labels already filled, so later passes do not repeat them
  const says: string[] = [];
  const answers: string[] = [];
  const p = (id: string, line: string, state: Progress["state"]) => ctx.progress?.({ id, text: line.slice(0, 160), state });
  const label = (ref?: number) => fields.find((f) => f.ref === ref)?.name || `element ${ref}`;
  // Anything that may submit, send or pay always gets its own card, even after "Approve all": a click on a form's
  // submit control (checked in the page, not by its label), a click whose label says so, Return or Enter, and typed
  // text that contains a newline (which presses Return).
  const submitRefs = new Set<number>();
  // Auto: "Next" and "Back" only move through a form, they are not the submission
  // (pages only: there the label is the page's own; and not once your details were typed, which "Next" may send)
  const mineIn = (step: Step, all: Step[]) => personalTyped || all.slice(0, Math.max(0, all.indexOf(step))).some((s) => s.personal); // your details are in the page by then
  const navOnly = (step: Step, all: Step[] = []) => onPage && mode === "auto" && step.do === "click" && !mineIn(step, all) &&
    /^(next( step| page)?|back|previous)$/i.test(label(step.ref).trim());
  const infoOf = new Map<number, SubmitInfo>(); // page: what each planned click would do (from the page itself)
  const searchRefs = new Set<number>(); // page: clicks that only run a search (GET): no card
  let personalTyped = false; // something filled from the user's details: a GET would put it in the address
  /** Why a step needs its own card (reason code for the log, words for the card), or null when it does not. */
  const riskWhy = (step: Step, all: Step[] = []): { code: string; text: string } | null => {
    if (step.do === "launch") return mode === "auto" ? null : { code: "launch", text: "This opens an app on your computer." };
    if (step.do === "click") {
      if (navOnly(step, all)) return null;
      const lab = onPage ? label(step.ref) : step.what ?? "";
      if (onPage && searchRefs.has(step.ref!)) return null;
      if (onPage && submitRefs.has(step.ref!)) {
        const i = infoOf.get(step.ref!);
        return { code: i?.method === "post" ? "submit-post" : "submit", text: `This submits a form${i?.host ? " (" + (i.method ?? "post").toUpperCase() + " to " + i.host + ")" : ""}.` };
      }
      const risk = clickRisk(lab, onPage);
      // a page's own script can send what was filled in from any button, with no form submission to see: not without a yes
      if (!risk && onPage && mineIn(step, all) && /button|link|menuitem/i.test(fields.find((f) => f.ref === step.ref)?.role ?? "button")) {
        return { code: "may-send", text: "It may send the details just filled in from your file." };
      }
      return risk;
    }
    if (step.do === "key" && /^(Return|Enter)$/i.test(step.name ?? "")) {
      const i = all.indexOf(step);
      const typed = i > 0 && all[i - 1]?.do === "type" ? all[i - 1] : undefined;
      const field = typed && all[i - 2]?.do === "click" ? all[i - 2]?.what : undefined;
      const v = onPage ? "unknown" : returnVerdict(text, field, Boolean(typed?.personal));
      return v === "search" ? null : { code: v === "compose" ? "return-compose" : "return-unknown", text: v === "compose" ? "Return may send this message." : "Return may submit or send here." };
    }
    if (step.do === "type" && /[\r\n]/.test(step.text ?? "")) return { code: "newline", text: "The text contains a new line, which presses Return." };
    return null;
  };
  const risky = (step: Step, all: Step[] = []) => riskWhy(step, all) !== null;
  // handed to the browser helpers, which call it right after their own waits (scrolling, focusing), before any effect
  const abortCheck = (at: string) => {
    fakeHooks.duringHelper?.(at);
    return gone();
  };
  let hidden = false; // the mascot is hidden while it acts on the screen; always shown again at the end
  const describe = (step: Step) => {
    if (step.do === "fill") return `Fill “${label(step.ref)}” with “${step.value}”`;
    if (step.do === "click" && onPage) return `Click “${label(step.ref)}” on the page`;
    if (step.do === "click") return `Click “${step.what || "?"}”`;
    if (step.do === "type") return `Type “${step.text}”`;
    if (step.do === "scroll") return `Scroll ${(step.amount ?? 5) < 0 ? "up" : "down"}`;
    if (step.do === "launch") return `Open the app “${step.app}”`;
    if (step.do === "chord") return `Press ${(step.keys ?? []).join("+")}`;
    return `Press ${step.name}`;
  };
  let remote: ReturnType<typeof startRemote> | null = null;
  const mode = permission; // fixed for this request
  let all = mode === "auto"; // "Approve all" covers every later pass too
  let waited = 0;
  let shot: { mime: string; data: string } | null = null; // the screenshot the current plan was made from
  /** Cut-outs for the clicks among these steps, and a line for the card when one could not be made. */
  const shotsOf = (list: Step[]) => {
    const clicks = onPage ? [] : list.filter((s) => s.do === "click");
    const shots = clicks.flatMap((s) => {
      const c = shot && cropAt(shot, s.x!, s.y!);
      return c ? [{ ...c, label: (list.length > 1 ? `${list.indexOf(s) + 1}. ` : "") + (s.what || "?") }] : [];
    });
    return { shots, note: shots.length < clicks.length ? "\n⚠ No picture of where this clicks: the name is only the AI's word for it." : "" };
  };
  let lookThumb: Uint8Array | null = null; // a tiny copy of the last look, to tell whether the screen changed
  const quick = !url && !onPage && screenSession ? matchInstant(text, OS, lastScroll) : null; // instant commands run in control mode only
  let fixed = 0; // ms spent in the engine's own settle waits (HIDE_MS and the like)
  const settle = async (ms: number) => { fixed += ms; await wait(ms); };
  const finish = (extra: Record<string, unknown> = {}) =>
    log("done", { total: secs(t0), waiting_for_you: (waited / 1000).toFixed(1), fixed_ms: fixed, done: done.length, skipped: skipped.length, ...extra });

  try {
    for (let pass = 0; pass < MAX_PASSES; pass++) { // a page can take several looks too: a form that goes on after "Next"
      if (gone()) { skipped.push(stopped()); break; } // before the look: no picture is even taken
      // ---- look and plan ----
      let plan: Plan;
      let t = Date.now();
      p(`look${pass}`, onPage ? "Reading the page" : "Looking at your screen", "run");
      if (quick && !pass) { // an instant command: no screenshot, no model, nothing leaves the computer
        plan = { actions: quick.steps as Step[], more: false };
        log("instant", { steps: plan.actions!.length });
        p(`look${pass}`, "Instant command (no AI needed)", "ok");
      } else if (onPage) {
        const snap = await browser.snapshotPage({ includeOffscreen: true }); // the whole page: one pass is enough
        fields = snap.nodes.slice(0, 200).map((n) => ({ ref: n.ref, role: n.role, name: n.name.slice(0, 120) }));
        log("snapshot", { secs: secs(t), nodes: snap.nodes.length, sent: fields.length });
        p(`look${pass}`, `Read the page (${fields.length} fields)`, "ok");
        if (gone()) { skipped.push(stopped()); break; } // Sleep while the page was read: nothing is sent to the brain
        nodeOf = new Map(fields.map((f) => [f.ref, browser.refNode(f.ref)])); // the nodes the plan will be about
        t = Date.now();
        p(`plan${pass}`, "Asking the AI for a plan", "run");
        // what was done, by label and action only: a filled value never goes back to the model
        const record = done.map((d) => d.replace(/^Fill (“.*?”) with “[\s\S]*”$/, "Filled $1").split("\n")[0]!);
        plan = (await ctx.request({ act: text, page: { title: snap.page.title, fields }, done: record, rid })) as Plan;
      } else {
        let image: { mime: string; data: string };
        try {
          image = await fullScreenshot(ctx.mascot(), pass ? LATER_SHOT_WIDTH : undefined);
        } catch (e) {
          log("screenshot-failed", { secs: secs(t) });
          p(`look${pass}`, "Could not take a screenshot (refused, cancelled or no portal)", "fail");
          if (pass) break; // keep what earlier passes did
          return { error: (e as Error).message };
        }
        log("screenshot", { pass, secs: secs(t), kb: Math.round(image.data.length * 0.75 / 1024), mime: image.mime });
        // the same picture as the last look: nothing the last steps did showed, so another plan would repeat them.
        // Checked once more after a moment (the screen may be slow), then stopped here instead of asking the AI again.
        let thumb = thumbOf(image);
        if (pass && sameScreen(lookThumb, thumb)) {
          await settle(UNCHANGED_RETRY_MS);
          try {
            image = await fullScreenshot(ctx.mascot(), LATER_SHOT_WIDTH);
          } catch {
            log("screenshot-failed", { pass, retry: true });
            p(`look${pass}`, "Could not take a screenshot (refused, cancelled or no portal)", "fail");
            break; // keep what earlier passes did; the earlier image is not reused or compared
          }
          thumb = thumbOf(image);
          if (sameScreen(lookThumb, thumb)) {
            log("unchanged", { pass });
            p(`look${pass}`, "The screen did not change", "info");
            skipped.push("The screen did not change after the last step, so Dom stopped instead of asking the AI again.");
            break;
          }
        }
        lookThumb = thumb;
        shot = image;
        p(`look${pass}`, `Looked at your screen (${secs(t)} s)`, "ok");
        if (gone()) { skipped.push(stopped()); break; } // Sleep during the capture: the image is never handed to the brain
        t = Date.now();
        p(`plan${pass}`, "Asking the AI for a plan", "run");
        plan = (await ctx.request({ act: text, image, done: [...filled], rid })) as Plan;
      }
      log("plan", { mode: onPage ? "page" : "screen", pass, secs: secs(t), steps: plan.actions?.length ?? 0, more: Boolean(plan.more), error: Boolean(plan.error) });
      if (plan.error) {
        p(`plan${pass}`, "The AI could not make a plan: " + plan.error, "fail");
        if (pass) break;
        return { error: plan.error };
      }
      p(`plan${pass}`, plan.answer ? "The AI answered from what it saw" : (plan.actions?.length ? `Plan ready: ${plan.actions.length} step${plan.actions.length === 1 ? "" : "s"} (${secs(t)} s)` : "The AI planned no steps"), plan.actions?.length || plan.answer ? "ok" : "info");
      if (plan.answer) answers.push(plan.answer);
      if (gone()) { skipped.push(stopped()); break; }
      if (plan.say) says.push(plan.say);
      skipped.push(...(plan.skipped ?? []));
      const steps = plan.actions ?? [];
      if (!steps.length) break;
      if (onPage) { // which clicks submit a form, whatever they are called
        for (const s of steps) {
          if (s.do !== "click" || s.ref === undefined) continue;
          try {
            const info = await browser.callRef<SubmitInfo>(s.ref, SUBMIT_INFO);
            infoOf.set(s.ref, info);
            if (!info.submits) continue;
            if (safeSearch(info, label(s.ref), personalTyped || steps.some((x) => x.personal))) searchRefs.add(s.ref);
            else submitRefs.add(s.ref);
          } catch {} // a detached element: the label check still applies
        }
      }

      // ---- one card for the whole pass (unless "Approve all" was given earlier) ----
      // Clicks on the screen are approved look by look, in every mode: nothing but a person can tell what is really under
      // them, so an earlier "Approve all" (or Auto) does not cover a screen nobody has seen yet.
      let passAll = all && (onPage || !steps.some((s) => s.do === "click"));
      if (!passAll && mode !== "manual" && steps.length > 1 && !steps.every((x) => x.instant)) {
        const t = Date.now();
        const list = steps.map((s, i) => `${i + 1}. ${describe(s)}${risky(s, steps) ? "  ⚠ may submit or send (asks again)" : s.do === "launch" ? "  (asks again)" : ""}`).join("\n");
        const head = (plan.say ? plan.say + "\n\n" : "") +
          (pass ? `More of the form (part ${pass + 1}). This look sent a new screenshot, which shows what was typed so far.\n` : "");
        const pics = shotsOf(steps);
        const d = await approve(ctx.mascot(), head + list + pics.note, true, "", pics.shots);
        waited += Date.now() - t;
        if (d === "no") {
          skipped.push(pass ? "Stopped before the rest of the form." : "Cancelled before any step ran.");
          break;
        }
        all = passAll = d === "all";
      }

      // ---- run it ----
      let clicked = false; // on the screen, typing goes only into what one of our clicks just focused
      let stop = false;
      let open: { id: string; text: string; sk: number } | null = null; // the step being shown as "running"
      const closeStep = () => { // finished: a reason was added to `skipped` when it did not happen
        if (!open) return;
        const failed = skipped.length > open.sk;
        p(open.id, failed ? skipped[skipped.length - 1]! : open.text, failed ? "fail" : "ok");
        open = null;
      };
      for (const step of steps) {
        closeStep();
        open = { id: `s${pass}-${steps.indexOf(step)}`, text: describe(step), sk: skipped.length };
        p(open.id, open.text, "run");
        if (gone()) {
          skipped.push(stopped());
          stop = true;
          break;
        }
        let why = riskWhy(step, steps);
        let card = describe(step) + (why ? "\n⚠ " + why.text : "");
        if (onPage && step.do === "fill") {
          try {
            const info = await browser.callRef<{ type: string; hint: string }>(step.ref!, FIELD_INFO);
            if (secretField(info)) {
              skipped.push(`“${label(step.ref)}”: a password or payment field (left for you)`);
              continue;
            }
          } catch (e) {
            skipped.push(`“${label(step.ref)}”: ${(e as Error).message}`);
            continue;
          }
        }
        if (!onPage && (step.do === "type" || step.do === "key") && !clicked && !step.instant) {
          skipped.push(`${card}: nothing was clicked first, so it could land in the wrong window`);
          continue;
        }
        // a button's type can change while the plan runs (an earlier fill may turn it into a submit): ask the page
        // again for every click; if it cannot say, treat the click as a submit
        const submitNow = async (): Promise<SubmitInfo> => {
          try {
            return await browser.callRef<SubmitInfo>(step.ref!, SUBMIT_INFO);
          } catch {
            return { submits: true }; // cannot tell: treat it as a submit
          }
        };
        if (onPage && step.do === "click") {
          const info = await submitNow();
          infoOf.set(step.ref!, info);
          searchRefs.delete(step.ref!);
          submitRefs.delete(step.ref!);
          if (info.submits) (safeSearch(info, label(step.ref), personalTyped) ? searchRefs : submitRefs).add(step.ref!);
        }
        why = riskWhy(step, steps); // the live check may have just found it
        const askedAsRisky = why !== null;
        if (why) card = describe(step) + "\n⚠ " + why.text;
        const gk = onPage ? null : grantKey(step as { do: string; id?: string }, why?.code ?? null); // routine screen steps only
        const remembered = isAllowed(gk); // "Always allow" was chosen before for exactly this
        if (remembered) log("card", { code: "remembered", kind: step.do, decision: "skipped" });
        const inert = step.instant === true && mode !== "manual"; // a command the user typed word for word and that cannot send or pay
        if (!remembered && !inert && (!passAll || askedAsRisky || (step.do === "launch" && mode !== "auto"))) { // Approve all does not cover opening an app; Auto does
          if (hidden) ctx.mascot()?.showInactive();
          hidden = false;
          const t = Date.now();
          const pics = shotsOf([step]);
          const d = await approve(ctx.mascot(), card + pics.note, false, shouldOffer(gk) ? (step.do === "launch" ? `opening ${step.app ?? "this app"}` : "Return in this kind of box") : "", pics.shots);
          waited += Date.now() - t;
          log("card", { code: why?.code ?? (passAll ? "approve-all" : "step"), kind: step.do, decision: d });
          if (gk && d !== "no") { if (d === "always") allow(gk); else noteApproval(gk); }
          if (d === "no") {
            skipped.push(`${card} (not approved; stopped here)`);
            stop = true;
            break;
          }
        }
        if (gone()) { // Sleep while a card was open or an earlier step ran
          skipped.push(stopped());
          stop = true;
          break;
        }
        const tStep = Date.now();
        let counted = false; // a page click is recorded as soon as it happened
        if (onPage) {
          try {
            if (step.do === "fill" && step.personal) personalTyped = true;
            if (step.do === "fill") { // the field may have changed while the card waited: check again, right before typing
              const again = await browser.callRef<{ type: string; hint: string }>(step.ref!, FIELD_INFO);
              if (secretField(again)) {
                skipped.push(`“${label(step.ref)}”: a password or payment field (left for you)`);
                continue;
              }
            }
            await fakeHooks.beforePageEffect?.(step);
            if (gone()) { // Sleep while the page was being asked: no effect after that
              skipped.push(stopped());
              stop = true;
              break;
            }
            if (step.do === "click") {
              // the check runs after the element is scrolled into view, the last moment before the press: a button
              // that has become a submit control then gets its own card, even after "Approve all"
              // a click already approved as a submit has no check; a plain click is checked after the scroll and guarded
              // against submitting during the click itself (see clickRef)
              const verify = askedAsRisky || navOnly(step, steps) || searchRefs.has(step.ref!) ? undefined : async (run: <T>(fn: string) => Promise<T>) => {
                await fakeHooks.afterScroll?.(run); // test-only: the page changes while the element is scrolled into view
                try {
                  const info = await run<SubmitInfo>(SUBMIT_INFO);
                  return !info.submits || safeSearch(info, label(step.ref), personalTyped); // a search that appeared meanwhile needs no card
                } catch {
                  return false; // cannot tell: treat it as a submit
                }
              };
              try {
                await browser.clickRef(step.ref!, abortCheck, verify);
              } catch (e) {
                // "needs-approval": the click was NOT made (it would submit); "submit-blocked": it was made and only
                // its submission was held, so approving resumes that submission and must not click again
                const held = (e as Error).message;
                if (held !== "needs-approval" && held !== "submit-blocked") throw e;
                submitRefs.add(step.ref!);
                if (held === "submit-blocked") { // the click itself did happen: record it whatever follows
                  done.push(card);
                  counted = true;
                }
                if (gone()) { // Sleep while the click ran: no card for the old plan on a new mascot
                  if (held === "submit-blocked") await browser.resumeBlockedSubmit(false).catch(() => "discarded");
                  skipped.push(stopped());
                  stop = true;
                  break;
                }
                const t = Date.now();
                const d = await approve(ctx.mascot(), describe(step) + "\n⚠ " + (why?.text ?? "This may submit a form."));
                waited += Date.now() - t;
                log("card", { code: why?.code ?? "late-submit", kind: step.do, decision: d });
                if (d === "no" || gone()) {
                  if (held === "submit-blocked") await browser.resumeBlockedSubmit(false).catch(() => "discarded");
                  skipped.push(`${describe(step)} (not approved; stopped here)`);
                  stop = true;
                  break;
                }
                if (held === "submit-blocked") {
                  await fakeHooks.beforeResume?.();
                  const res = await browser.resumeBlockedSubmit(true, abortCheck);
                  if (res !== "submitted") { // gone to sleep meanwhile, or the held button is no longer a valid submitter
                    skipped.push(gone() ? stopped()
                      : res === "invalid" ? `${describe(step)}: the page changed while waiting, so the held submission was not sent`
                      : res === "refused" ? `${describe(step)}: the page's own checks stopped the submission (a required field may be empty); nothing was sent`
                      : `${describe(step)}: the held submission is no longer available (the page changed); ask again for a new plan`);
                    stop = true;
                    break;
                  }
                } else await browser.clickRef(step.ref!, abortCheck); // confirmed: no second question
              }
              if (!counted) {
                done.push(card); // the click happened: it is recorded even if the page then changed under later steps
                counted = true;
              }
              // a click can change the page (Next, a menu): later refs must still be the same nodes the plan meant
              const rest = steps.slice(steps.indexOf(step) + 1).filter((s) => s.ref !== undefined);
              if (rest.length) {
                const snap = await browser.snapshotPage({ includeOffscreen: true });
                const names = new Map(snap.nodes.map((n) => [n.ref, n.name.slice(0, 120)]));
                if (rest.some((s) => names.get(s.ref!) !== label(s.ref) || browser.refNode(s.ref!) !== nodeOf.get(s.ref!))) {
                  if (onPage && plan.more && pass + 1 < MAX_PASSES) break; // the form goes on: look at the new page and plan again
                  skipped.push("The page changed after that click, so the remaining steps were not run (ask again for the rest).");
                  stop = true;
                  break;
                }
              }
            } else {
              const r = await browser.callRef<string>(step.ref!, SET_VALUE, [step.value], abortCheck);
              if (r === "type" && gone()) { // Sleep between clearing the field and typing into it
                skipped.push(stopped());
                stop = true;
                break;
              }
              if (r === "type") await browser.typeRef(step.ref!, step.value!, false, abortCheck);
              else if (r) {
                skipped.push(`“${label(step.ref)}”: ${r}`);
                continue;
              }
            }
          } catch (e) { // a page-side error is a skipped field, not a filled one
            if (gone()) { // the helper stopped because Sleep came during its own wait
              skipped.push(stopped());
              stop = true;
              break;
            }
            skipped.push(`“${label(step.ref)}”: ${(e as Error).message}`);
            continue;
          }
        } else if (step.do === "launch") {
          // no screen helper needed: the desktop opens it. Only an installed app's own id is ever run, never text from the model
          try {
            await launchApp(step.id ?? "");
          } catch (e) {
            skipped.push(`${card}: ${(e as Error).message}`);
            stop = true;
            break;
          }
          for (let i = 0; i < LAUNCH_SETTLE_MS / 250 && !gone(); i++) await settle(250); // its window takes a moment: the next look is after this
          filled.push(describe(step));
        } else {
          if (!remote) {
            remote = screenSession ?? startRemote(); // in control-screen mode GNOME already said yes
            const r = await remote.ready;
            if (r.error) return { error: r.error };
          }
          if (!hidden) { // out of the way once, so focus and clicks go to the app underneath
            const m = ctx.mascot();
            if (m && !m.isDestroyed() && m.isVisible()) { // wait for the window to be gone, not a fixed guess
              const gone_ = new Promise<void>((r) => m.once("hide", () => r()));
              m.hide();
              await Promise.race([gone_, wait(300)]);
              await settle(HIDE_MS);
            } else m?.hide();
            hidden = true;
          }
          if (gone()) { // Sleep while the helper started or the mascot was hiding: nothing is sent
            skipped.push(stopped());
            stop = true;
            break;
          }
          if (step.do === "click" || step.do === "scroll") await showPointer(step.x!, step.y!, step.do); // the orange ring, a moment before it acts
          if (gone()) { // Sleep while the ring was shown: nothing is sent
            hidePointer(true);
            skipped.push(stopped());
            stop = true;
            break;
          }
          const msg = step.do === "click" ? { click: [step.x, step.y] } : step.do === "type" ? { type: step.text }
            : step.do === "scroll" ? { scroll: [step.x, step.y, step.amount ?? 5] } : step.do === "chord" ? { chord: step.keys } : { key: step.name };
          const r = await remote.send(msg).catch((e: Error) => ({ error: e.message })); // the helper may have exited
          if (r.error) {
            skipped.push(`${card}: ${r.error}`);
            stop = true;
            break;
          }
          if (step.do === "click") clicked = true;
          if (step.do === "scroll") await settle(SCROLL_SETTLE_MS); // let the page settle before the next look
          if (step.instant && quick?.scroll !== undefined) lastScroll = { t: Date.now(), amount: quick.scroll };
        }
        log("step", { do: step.do, secs: secs(tStep) });
        // the summary: a screen click and the typing after it read as one line, "Email: …"
        const prev = steps[steps.indexOf(step) - 1];
        if (!onPage && step.do === "type" && prev?.do === "click") {
          filled.push(prev.what ?? "?");
          done.splice(done.lastIndexOf(describe(prev)), 1, `${prev.what ?? "a field"}: ${step.text}`);
        } else if (step.do !== "scroll" && !counted) done.push(card);
        // what a later look must not repeat: a Return that started a search, a click that is not part of a field
        if (!onPage && (step.do === "key" || (step.do === "click" && steps[steps.indexOf(step) + 1]?.do !== "type"))) filled.push(describe(step));
      }
      closeStep();
      hidePointer(); // out of the next screenshot
      if (hidden) ctx.mascot()?.showInactive();
      hidden = false;
      if (stop || !plan.more) break;
    }
  } finally {
    hidePointer(true);
    if (hidden) {
      const m = ctx.mascot();
      if (m && !m.isDestroyed()) m.showInactive(); // also when a step threw
    }
    if (remote !== screenSession) remote?.close(); // the mode's session stays open
    finish();
  }
  return { say: says[0] ?? "", ...(answers.length ? { answer: answers.join("\n\n") } : {}), done, skipped };
}
