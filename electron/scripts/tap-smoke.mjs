// The microphone page of the wake word (macOS path, but it runs anywhere): Chromium's fake microphone goes through
// getUserMedia + the AudioWorklet and arrives as exact 100 ms blocks of 16 kHz mono 16-bit audio.
// Run: sh scripts/headless.sh electron scripts/tap-smoke.mjs   (after npm run build)
import { app } from "electron";
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.on("window-all-closed", () => {}); // like the real app: the tray keeps it alive
const failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
app.whenReady().then(async () => {
  const { startTap, stopTap } = await import("../dist/companion-tap.js");
  const chunks = [];
  const t0 = Date.now();
  const r = await startTap((c) => chunks.push(c), "linux"); // "linux": no macOS permission step; the page is the same
  check("the microphone page starts", !r.error, JSON.stringify(r));
  await new Promise((res) => setTimeout(res, 3500));
  stopTap();
  const n = chunks.length;
  check("about ten blocks a second arrive (3 s of audio)", n >= 20 && n <= 40, `${n} blocks in ${Date.now() - t0} ms`);
  check("every block is exactly 3200 bytes (100 ms of 16 kHz mono 16-bit)", n > 0 && chunks.every((c) => c.length === 3200));
  let peak = 0;
  for (const c of chunks) for (let i = 0; i + 1 < c.length; i += 2) peak = Math.max(peak, Math.abs(c.readInt16LE(i)));
  check("the audio is not silence (the fake microphone beeps)", peak > 1000, `peak ${peak}`);
  const after = chunks.length;
  await new Promise((res) => setTimeout(res, 500));
  check("nothing arrives after it is stopped", chunks.length === after);
  console.log(failures.length ? `FAILED: ${failures.join(", ")}` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
