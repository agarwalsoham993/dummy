// Which computer this is, and what Dom can do on it. Linux has everything. macOS and Windows get chat, the Gemini API,
// screenshots, notes, voice and the local actions; the features built on GNOME pieces (the agy and Claude Code
// backends, Control screen, the wake word and the GNOME shortcuts) are hidden there instead of failing.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Python on Windows writes pipes in the local code page unless told otherwise; the brain talks JSON with any language in it
process.env.PYTHONUTF8 = "1";

export type OS = "linux" | "darwin" | "win32";
export const OS: OS = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";

/** An app opened from Finder gets only /usr/bin:/bin:/usr/sbin:/sbin: programs from Homebrew or in ~/.local/bin (claude, pdftotext) would not be found. */
export const macPath = (path: string, home: string) =>
  [...new Set([...path.split(":").filter(Boolean), "/opt/homebrew/bin", "/usr/local/bin", home + "/.local/bin"])].join(":");
if (OS === "darwin") process.env.PATH = macPath(process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin", homedir());

export const features = (os: OS = OS) => ({
  agyBackend: os === "linux" || os === "darwin", // bwrap (Linux) or sandbox-exec (macOS) around the CLIs; keyring or Keychain sign-in
  screenControl: os === "linux" || os === "darwin", // GNOME remote-desktop portal (scripts/remote.py) or CGEvents (scripts/remote_mac.py)
  wakeWord: os === "linux" || os === "darwin", // arecord (Linux) or the app's own microphone page (macOS, companion-tap.ts)
  gnomeShortcuts: os === "linux",
  xdgAutostart: os === "linux",
});

/** The global shortcuts, as shown to the user. macOS and Windows register them from the app (Electron globalShortcut); GNOME's are installed in its own settings. */
export const shortcutsText = (os: OS = OS) =>
  os === "linux" ? "Super+Shift+C open · V speak · S screenshot · X control screen"
  : os === "darwin" ? "Cmd+Option+C open · V speak · S screenshot · X control screen"
  : "Ctrl+Alt+C open · V speak · S screenshot";

/** How to add the wake-word recogniser when it is missing (the Mac installer adds it by itself). */
export const listenerHow = (os: OS = OS) => (os === "darwin" ? "run Dom's install line again, it adds it." : "run  sh ~/.clawd/app/electron/scripts/install-listener.sh  once.");

const root = join(import.meta.dirname, "..");
/** The Python that runs pii/*.py: the installer writes the full path to `.python`; otherwise the usual name for the OS. */
export function pythonCmd(os: OS = OS, file = join(root, ".python")): string {
  try { const p = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim(); if (p && existsSync(p)) return p; } catch { /* not installed by the installer */ }
  return process.env.COMPANION_PYTHON || (os === "win32" ? "python" : "python3");
}
export const PY = pythonCmd();

/** What to do about a macOS privacy permission (Screen Recording, Microphone, Accessibility) before using it. Other systems: just go.
 *  Electron never says "not-determined" for the screen: a first use looks refused, so askScreen (companion-act.ts) asks macOS first.
 *  "ask": macOS shows its own prompt on first use. "settings": it was refused, so open the pane and say so in plain words. */
export type Access = "granted" | "denied" | "restricted" | "not-determined" | "unknown";
export function accessPlan(os: OS, kind: "screen" | "microphone" | "accessibility", status: Access): { act: "go" | "ask" | "settings"; pane?: string; message?: string } {
  if (os !== "darwin" || status === "granted" || status === "unknown") return { act: "go" };
  if (status === "not-determined") return { act: kind === "microphone" ? "ask" : "go" }; // the screen capture itself makes macOS ask
  // Accessibility has no "not determined": the caller passes granted, or denied after it asked macOS to show its prompt
  const name = { screen: "Screen Recording", microphone: "Microphone", accessibility: "Accessibility" }[kind];
  return {
    act: "settings", pane: { screen: "Privacy_ScreenCapture", microphone: "Privacy_Microphone", accessibility: "Privacy_Accessibility" }[kind],
    message: `Allow ${name} for Dom in System Settings > Privacy & Security, then ${kind === "screen" ? "quit Dom and open it again" : "try again"}.` +
      (status === "restricted" ? " (A profile on this Mac restricts it: ask whoever manages the Mac.)" : " Already on there? After Dom is updated it can be out of date: remove Dom from the list and add it again."),
  };
}
