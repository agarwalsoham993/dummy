// The microphone for the wake word on macOS (Linux uses arecord inside pii/listen.py). A hidden page captures it with
// getUserMedia + an AudioWorklet and sends 100 ms blocks of 16 kHz mono 16-bit audio here; the caller hands them to the
// listener. The page exists only while listening: close it and the macOS microphone indicator goes out.
import { BrowserWindow, ipcMain, shell, systemPreferences } from "electron";
import { join } from "node:path";
import { OS, accessPlan } from "./platform.js";

let win: BrowserWindow | null = null;
let sink: ((chunk: Buffer) => void) | null = null;
let settle: ((r: { error?: string }) => void) | null = null;
const fromTap = (e: { sender: unknown }) => win !== null && !win.isDestroyed() && e.sender === win.webContents; // no other page may feed the listener

ipcMain.on("companion:pcm", (e, buf: unknown) => { if (fromTap(e) && sink && buf instanceof ArrayBuffer) sink(Buffer.from(buf)); });
ipcMain.on("companion:pcm-ready", (e) => { if (fromTap(e)) settle?.({}); });
ipcMain.on("companion:pcm-failed", (e) => { if (fromTap(e)) settle?.({ error: "The microphone could not be opened." }); });

export async function startTap(into: (chunk: Buffer) => void, os = OS): Promise<{ error?: string }> {
  stopTap();
  if (os === "darwin") {
    const plan = accessPlan(os, "microphone", systemPreferences.getMediaAccessStatus("microphone"));
    if (plan.act === "ask" && !(await systemPreferences.askForMediaAccess("microphone"))) return { error: accessPlan(os, "microphone", "denied").message! };
    if (plan.act === "settings") { void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?" + plan.pane); return { error: plan.message! }; }
  }
  sink = into;
  const w = win = new BrowserWindow({ show: false, webPreferences: { preload: join(import.meta.dirname, "..", "mascot", "tap-preload.cjs"), contextIsolation: true, sandbox: true } });
  const ready = new Promise<{ error?: string }>((r) => { settle = r; setTimeout(() => r({ error: "The microphone did not start." }), 15_000).unref(); });
  w.loadFile(join(import.meta.dirname, "..", "mascot", "tap.html")).catch(() => settle?.({ error: "The microphone could not be opened." }));
  const r = await ready;
  if (r.error && win === w) stopTap();
  return r;
}

export function stopTap() {
  sink = null;
  settle?.({ error: "stopped" });
  settle = null;
  const w = win;
  win = null;
  if (w && !w.isDestroyed()) w.destroy();
}
