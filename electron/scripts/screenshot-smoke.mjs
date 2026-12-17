// macOS: Control screen's screenshot of the main display. A Mac runner has no Screen Recording permission and no person to
// grant it, so two outcomes are right: a real image, or a plain refusal that names Screen Recording. Anything else (a crash,
// the GNOME helper being run, an empty image) fails. Run: electron scripts/screenshot-smoke.mjs   (macOS only)
import { app } from "electron";
app.on("window-all-closed", () => {});
if (process.platform !== "darwin") { console.log("skipped: macOS only"); process.exit(0); }
app.whenReady().then(async () => {
  const { macScreenshot } = await import("../dist/companion-act.js");
  let ok = false, what = "";
  try {
    const r = await macScreenshot(null, 800);
    ok = typeof r.data === "string" && r.data.length > 100 && /^image\//.test(r.mime);
    what = `a real image: ${r.mime}, ${Math.round(r.data.length * 0.75 / 1024)} KB`;
  } catch (e) {
    ok = /Screen Recording|Screenshot failed or was refused/.test(String(e.message)); // only the refusals macScreenshot itself raises; anything else fails the test
    what = "refused: " + e.message;
  }
  console.log(ok ? "  ok  " : "  FAIL", "macOS screenshot for Control screen:", what);
  console.log(ok ? "all ok" : "FAILED");
  app.exit(ok ? 0 : 1);
});
