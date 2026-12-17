// The real microphone path on a real Mac (informational): what macOS says about microphone access, and whether getUserMedia
// returns a stream from the real default input (a hosted runner has a "Null Audio Device": real plumbing, silent sound).
// It cannot click a permission prompt, so it gives up after 20 s. Run by .github/workflows/mac-probe.yml.
import { BrowserWindow, app, systemPreferences } from "electron";
app.on("window-all-closed", () => {});
if (process.platform !== "darwin") { console.log("skipped: not a Mac"); app.exit(0); }
app.whenReady().then(async () => {
  console.log("microphone status before:", systemPreferences.getMediaAccessStatus("microphone"));
  const ask = await Promise.race([systemPreferences.askForMediaAccess("microphone").then((g) => "granted=" + g), new Promise((r) => setTimeout(() => r("no answer in 20 s (a prompt waits for a person)"), 20000))]);
  console.log("askForMediaAccess:", ask, "| status after:", systemPreferences.getMediaAccessStatus("microphone"));
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await w.loadURL("data:text/html,<title>mic</title>");
  const r = await Promise.race([
    w.webContents.executeJavaScript(`navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{const t=s.getAudioTracks()[0];const o={ok:true,label:t.label,rate:t.getSettings().sampleRate};s.getTracks().forEach(x=>x.stop());return o}).catch(e=>({ok:false,error:e.name+": "+e.message}))`),
    new Promise((res) => setTimeout(() => res({ ok: false, error: "no answer in 20 s" }), 20000)),
  ]);
  console.log("getUserMedia:", JSON.stringify(r));
  app.exit(0);
});
