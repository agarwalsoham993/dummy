// The per-system branches, tested by passing the system in (nothing here needs a Mac). Run: npm run build && node scripts/platform-smoke.mjs
import { accessPlan, features, listenerHow, macPath, pythonCmd } from "../dist/platform.js";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };

const mac = features("darwin");
check("macOS has the CLI backends (sandbox-exec); Windows does not", mac.agyBackend && !features("win32").agyBackend);
check("macOS has Control screen and the wake word, but not the GNOME-only pieces", mac.screenControl && mac.wakeWord && !features("win32").screenControl && !features("win32").wakeWord && !mac.gnomeShortcuts && !mac.xdgAutostart);
check("Linux keeps everything", Object.values(features("linux")).every(Boolean));
check("Screen Recording: granted or first use goes ahead (macOS asks by itself)", accessPlan("darwin", "screen", "granted").act === "go" && accessPlan("darwin", "screen", "not-determined").act === "go");
const denied = accessPlan("darwin", "screen", "denied");
check("Screen Recording refused: opens the right pane and says what to do", denied.act === "settings" && denied.pane === "Privacy_ScreenCapture" && /Screen Recording/.test(denied.message) && /updated/.test(denied.message) && /open it again/.test(denied.message));
const ax = accessPlan("darwin", "accessibility", "denied");
check("Accessibility: granted goes ahead; refused opens its pane and names it", accessPlan("darwin", "accessibility", "granted").act === "go" && ax.act === "settings" && ax.pane === "Privacy_Accessibility" && /Accessibility/.test(ax.message) && accessPlan("linux", "accessibility", "denied").act === "go");
check("Microphone: first use asks, refused opens its own pane, a managed Mac says who to ask", accessPlan("darwin", "microphone", "not-determined").act === "ask" && accessPlan("darwin", "microphone", "denied").pane === "Privacy_Microphone" && /manages/.test(accessPlan("darwin", "microphone", "restricted").message));
check("other systems never touch these permissions", accessPlan("linux", "screen", "denied").act === "go" && accessPlan("win32", "microphone", "denied").act === "go");
check("python: the installer's .python file wins; else python3 on Mac and Linux, python on Windows", pythonCmd("darwin", "/nonexistent") === "python3" && pythonCmd("win32", "/nonexistent") === "python");

// install.sh: syntax, and its Mac-only pieces are present (it cannot be run here)
const sh = join(import.meta.dirname, "..", "..", "install.sh");
let syntax = true; try { execFileSync("sh", ["-n", sh]); } catch { syntax = false; }
const text = (await import("node:fs")).readFileSync(sh, "utf8");
check("a Mac app started from Finder finds Homebrew and ~/.local/bin programs, after the system's own and without repeats", macPath("/usr/bin:/bin:/usr/local/bin", "/Users/u") === "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin:/Users/u/.local/bin");
check("a missing recogniser: a Mac is told to run the install line, Linux the script", /install line/.test(listenerHow("darwin")) && /install-listener\.sh/.test(listenerHow("linux")));
// the Mac part of the installer must never touch the stubs that open Apple's install dialog, nor Homebrew
const macPart = text.slice(text.indexOf('if [ "$OS" = Darwin ]; then\n  # ---- Mac:'), text.indexOf("  # ---- Linux: git"));
check("install.sh parses, brings its own checked Node and Python on a Mac, and never needs Homebrew or Xcode tools there", syntax && macPart.length > 1000 && macPart.includes("shasum -a 256 -c") && !/brew install|xcode-select/.test(text) && text.trimEnd().endsWith('main "$@"') && text.includes("login item"));
console.log(failures.length ? `FAILED: ${failures.join(", ")}` : "all ok");
process.exit(failures.length ? 1 : 0);
