// The real orange-pointer window (not the test stand-in): it is made, shows an orange ring where asked, never takes
// the mouse, hides, and is gone a few seconds later. Run: npm run test:act (uses a virtual screen)
import { BrowserWindow, app, screen } from "electron";
app.commandLine.appendSwitch("disable-gpu"); // like Dom itself (companion.ts): software drawing, which is also what a capture needs on a Mac runner
const failures = [];
const check = (name, ok, detail = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${name} ${ok ? "" : detail}`); if (!ok) failures.push(name); };
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  try {
    const { showPointer, hidePointer, setPointerEnabled } = await import("../dist/companion-pointer.js");
    const overlays = () => BrowserWindow.getAllWindows();
    const t0 = Date.now();
    await showPointer(500, 500, "click");
    const w = overlays()[0];
    check("the ring window is made and shown without taking focus", overlays().length === 1 && w.isVisible() && !w.isFocusable(), String(overlays().length));
    check("it waits a moment so the ring is seen", Date.now() - t0 >= 300, String(Date.now() - t0));
    await new Promise((r) => setTimeout(r, 150));
    let img = null;
    try { img = await w.webContents.capturePage(); } catch (e) { console.log("  (the window cannot be captured here:", String(e.message).slice(0, 60) + "; the pixel check is skipped)"); }
    if (img) {
      const { width, height } = img.getSize(), bmp = img.toBitmap();
      let orange = 0;
      for (let i = 0; i < bmp.length; i += 4) { const [b, g, r, a] = [bmp[i], bmp[i + 1], bmp[i + 2], bmp[i + 3]]; if (a > 200 && r > 230 && g > 90 && g < 150 && b < 40) orange++; }
      check("the picture has orange pixels", orange > 100, `${orange} of ${width}x${height}`);
    }
    const t1 = Date.now();
    await showPointer(502, 501, "scroll");
    check("the same place again needs no new wait", Date.now() - t1 < 200, String(Date.now() - t1));
    hidePointer();
    check("hidden between looks (so it is not in a screenshot)", !w.isVisible());
    setPointerEnabled(false);
    await new Promise((r) => setTimeout(r, 200));
    check("turning it off closes the window", overlays().length === 0 || overlays().every((o) => o.isDestroyed()));
    await showPointer(100, 100, "click");
    check("off: nothing is shown", overlays().length === 0);
    const { sameScreen } = await import("../dist/companion-image.js");
    const flat = new Uint8Array(64 * 40).fill(120), dialog = flat.slice(); for (let i = 0; i < 12; i++) dialog[i] = 250; // a small area changes a lot
    const noise = flat.map((v, i) => v + (i % 2)); // tiny change everywhere
    check("same-screen check: a static or noisy screen is the same, a small dialog appearing is not", sameScreen(flat, flat) && sameScreen(flat, noise) && !sameScreen(flat, dialog) && !sameScreen(flat, null));
    check("a screen exists to draw on", screen.getPrimaryDisplay().bounds.width > 0);
  } catch (e) { check("ran without throwing", false, e.stack); }
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
