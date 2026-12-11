// Which computer this is, and what Clawd can do on it. Linux has everything. macOS and Windows get chat, the Gemini API,
// screenshots, notes, voice and the local actions; the features built on GNOME pieces (the agy and Claude Code
// backends, Control screen, the wake word and the GNOME shortcuts) are hidden there instead of failing.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Python on Windows writes pipes in the local code page unless told otherwise; the brain talks JSON with any language in it
process.env.PYTHONUTF8 = "1";

export type OS = "linux" | "darwin" | "win32";
export const OS: OS = process.platform === "win32" ? "win32" : process.platform === "darwin" ? "darwin" : "linux";

export const features = (os: OS = OS) => ({
  agyBackend: os === "linux",    // bwrap sandbox and the Secret Service keyring
  screenControl: os === "linux", // GNOME remote-desktop portal (pii/../scripts/remote.py)
  wakeWord: os === "linux",      // arecord
  gnomeShortcuts: os === "linux",
  xdgAutostart: os === "linux",
});

const root = join(import.meta.dirname, "..");
/** The Python that runs pii/*.py: the installer writes the full path to `.python`; otherwise the usual name for the OS. */
export function pythonCmd(os: OS = OS, file = join(root, ".python")): string {
  try { const p = readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim(); if (p && existsSync(p)) return p; } catch { /* not installed by the installer */ }
  return process.env.COMPANION_PYTHON || (os === "win32" ? "python" : "python3");
}
export const PY = pythonCmd();
