// soundPlaying() against the real thing. Linux: a stand-in `pactl` in PATH says RUNNING, then SUSPENDED (this machine may have no
// sound server); macOS: real audio is played with afplay and pmset must show it (run by CI on a Mac, informational if the runner has
// no audio device). Run: node scripts/voice-sound-smoke.mjs
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
const { soundPlaying } = await import("../dist/companion-voice-guard.js");
let bad = 0;
const check = (n, ok, x = "") => { console.log(ok ? "  ok  " : "  FAIL", n, ok ? "" : x); if (!ok) bad++; };
if (process.platform === "linux") {
  const d = mkdtempSync(join(tmpdir(), "pactl-"));
  const fake = (state) => { writeFileSync(join(d, "pactl"), `#!/bin/sh\necho "Sink #0"\necho "\\tState: ${state}"\n`); chmodSync(join(d, "pactl"), 0o755); };
  process.env.PATH = d + ":" + process.env.PATH;
  fake("RUNNING"); check("a sound server that is playing is noticed", await soundPlaying() === true);
  fake("SUSPENDED"); check("an idle one is not", await soundPlaying() === false);
  writeFileSync(join(d, "pactl"), "#!/bin/sh\nexit 1\n"); check("a failing pactl counts as not playing", await soundPlaying() === false);
} else if (process.platform === "win32") {
  // a Windows runner has no sound card: the C# must still compile and the COM calls must run, ending in "nodevice" (or a peak)
  const { WIN_PEAK_SCRIPT } = await import("../dist/companion-voice-guard.js");
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_PEAK_SCRIPT], { timeout: 60000 }).toString().trim();
  console.log("powershell said:", out);
  check("the sound meter code runs (a peak, or 'nodevice' on a machine without a sound card; never an error)", /^(peak=[0-9.]+|nodevice)$/.test(out), out);
  check("soundPlaying() answers without a crash", typeof (await soundPlaying()) === "boolean");
} else if (process.platform === "darwin") {
  try { execFileSync("say", ["-o", "/tmp/long.aiff", "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen"]); }
  catch (e) { check("a sound could be made to play", false, String(e.message).slice(0, 100)); }
  check("quiet before playing", await soundPlaying() === false);
  const p = spawn("afplay", ["/tmp/long.aiff"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 1500));
  const during = await soundPlaying();
  console.log("pmset while afplay runs:", execFileSync("pmset", ["-g", "assertions"]).toString().split("\n").filter((l) => /audio|afplay/i.test(l)).join(" | ").slice(0, 400));
  check("real playing audio is noticed on this Mac", during === true);
  p.kill(); await new Promise((r) => setTimeout(r, 3500));
  check("quiet again after it stops", await soundPlaying() === false);
}
console.log(bad ? `${bad} FAILED` : "sound check ok");
// on a Mac the result is informational until CI has shown a runner reports audio (MAC_SOUND_REQUIRED=1 makes it strict)
process.exit(bad && (process.platform !== "darwin" || process.env.MAC_SOUND_REQUIRED === "1") ? 1 : 0);
