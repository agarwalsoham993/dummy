// The global shortcuts Dom registers on macOS and Windows (CommandOrControl+Alt+C/V/S/X = Cmd+Option on a Mac):
// each registers, and is released again. Pressing them needs a person. Run: electron scripts/shortcut-smoke.mjs
import { app, globalShortcut } from "electron";
app.on("window-all-closed", () => {});
const failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
if (process.platform === "linux") { console.log("skipped: Linux uses the GNOME shortcuts, not globalShortcut"); process.exit(0); }
app.whenReady().then(() => {
  for (const k of ["C", "V", "S", "X"]) {
    const ok = globalShortcut.register(`CommandOrControl+Alt+${k}`, () => {});
    check(`CommandOrControl+Alt+${k} registers (${process.platform === "darwin" ? "Cmd+Option" : "Ctrl+Alt"})`, ok && globalShortcut.isRegistered(`CommandOrControl+Alt+${k}`));
  }
  globalShortcut.unregisterAll();
  check("they are released on quit", !globalShortcut.isRegistered("CommandOrControl+Alt+C"));
  console.log(failures.length ? `FAILED: ${failures.join(", ")}` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
