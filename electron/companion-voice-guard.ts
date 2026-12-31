// Who is really speaking? A sound can never prove it is the owner: a video, a call or another phone says the name just as
// well as a person does, and a recogniser on this computer cannot tell voices apart. So two rules protect the computer
// even when the name is heard by mistake:
//   1. The wake name is ignored while the computer is playing sound or nobody has touched it for a while (here).
//   2. Whatever is heard, voice can never START an action or send anything: the words wait in the box until the person
//      presses Enter (mascot.js, voiceStage). Only a real keyboard or mouse can do that.
// This file is rule 1. Both rules are tested in scripts/voice-guard-smoke.mjs.
import { execFile } from "node:child_process";
import { OS } from "./platform.js";

export const WAKE_MAX_IDLE_S = 300; // nobody has touched the keyboard or mouse for 5 minutes: a name heard now is not the owner's

/** True when a `pactl list sinks` text shows a sound card that is playing right now (State: RUNNING). */
export function parseSinks(text: string): boolean {
  return /^\s*State:\s*RUNNING\s*$/m.test(text);
}

/** True when `pmset -g assertions` (macOS) shows the audio system holding the Mac awake for playing sound. `own`: Dom's own processes.
 *  Each program has an entry of its own, but it names what the DEVICE can do: on a headset that is one device for both directions,
 *  Dom listening reads "audio-in audio-out", and every real voice would be ignored (found on a real Mac with mac-mic-e2e.mjs). */
export function parsePmset(text: string, own: number[] = []): boolean {
  // one entry per "pid" line, with an optional "Resources:" line after it. Listening on the microphone (Dom's own wake listening)
  // holds the same audio assertion with audio-in, which is not playback: with a Resources line only audio-out counts.
  for (const entry of text.split(/^\s*pid \d+/m).slice(1)) {
    const by = entry.match(/Created for PID:\s*(\d+)/i);
    if (by && own.includes(Number(by[1]))) continue;
    const res = entry.match(/Resources:\s*([^\n]*)/i);
    if (res) { if (/audio-out/i.test(res[1]!)) return true; continue; }
    if (/com\.apple\.audio\.[^"\n]*context\.preventuseridlesleep/i.test(entry)) return true;
  }
  return /^\s*Resources:\s*audio-out/im.test(text) && !/pid \d+/.test(text);
}

/** The text a Windows PowerShell check prints ("peak=0.0123": the loudness the sound card is playing now, 0 to 1) is playing when above this. */
export const parsePeak = (text: string): boolean => Number(text.match(/peak=([0-9.]+)/)?.[1] ?? 0) > 0.001;
// Windows: the default output device's own level meter (Core Audio IAudioMeterInformation), asked through PowerShell with a few lines
// of C#: no install, nothing recorded. "nodevice" (no sound card) and any error count as not playing.
export const WIN_PEAK_SCRIPT = `
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int f, int s, out IntPtr d); int GetDefaultAudioEndpoint(int f, int r, out IMMDevice d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioMeterInformation { int GetPeakValue(out float peak); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }
public static class Peak { public static float Get() {
  var e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom(); IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d);
  Guid iid = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"); object o; d.Activate(ref iid, 23, IntPtr.Zero, out o);
  float p; ((IAudioMeterInformation)o).GetPeakValue(out p); return p; } }
"@
try { Write-Output ("peak=" + [Peak]::Get().ToString([Globalization.CultureInfo]::InvariantCulture)) }
catch { if ($_.Exception.ToString() -match "80070490|Element not found|0x80070490") { Write-Output "nodevice" } else { Write-Output ("error=" + $_.Exception.Message) } }
`;

/** Is this computer playing sound? Linux: PulseAudio or PipeWire through pactl. macOS: the audio system's sleep assertion
 *  (`pmset`). Windows: not known, counts as no (the "away" check still applies). */
export function soundPlaying(own: number[] = []): Promise<boolean> {
  const run = (cmd: string, args: string[], parse: (t: string) => boolean) =>
    new Promise<boolean>((resolve) => // the locale is fixed: "State: RUNNING" is English only in the C locale
      execFile(cmd, args, { timeout: 1500, env: { ...process.env, LC_ALL: "C" } }, (err, out) => resolve(!err && parse(String(out)))));
  if (OS === "linux") return run("pactl", ["list", "sinks"], parseSinks);
  if (OS === "darwin") return run("pmset", ["-g", "assertions"], (t) => parsePmset(t, own));
  if (OS === "win32") return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_PEAK_SCRIPT], parsePeak);
  return Promise.resolve(false);
}

export type WakeVerdict = { ok: true } | { ok: false; why: "playing" | "away" };
/** Decide whether a heard name may start a request. `idleS`: seconds since the last key or mouse movement (0 when the system cannot say). */
export function wakeVerdict(o: { strict: boolean; playing: boolean; idleS: number }): WakeVerdict {
  if (!o.strict) return { ok: true };
  if (o.playing) return { ok: false, why: "playing" };
  if (o.idleS > WAKE_MAX_IDLE_S) return { ok: false, why: "away" };
  return { ok: true };
}

export function selftest() {
  const ok = (c: boolean, m: string) => { if (!c) throw new Error("voice guard selftest: " + m); };
  const aud = (res: string) => `   pid 412(coreaudiod): [0x000b0001] 00:00:09 PreventUserIdleSystemSleep named: "com.apple.audio.Built-in.context.preventuseridlesleep"\n${res}`;
  ok(parsePmset(aud("")) && parsePmset(aud("\tResources: audio-out\n")) && parsePmset(aud("\tResources: audio-in audio-out\n")), "pmset playing");
  ok(!parsePmset(aud("\tResources: audio-in\n")), "listening on the microphone is not playback (Dom's own wake listening)");
  const both = aud("\tCreated for PID: 2803. \n\tResources: audio-in audio-out Headset_UID \n");
  ok(!parsePmset(both, [2803]) && parsePmset(both, [99]) && parsePmset(both + both.replace("2803", "3057"), [2803]), "a headset: Dom listening is not playback, another program beside it is");
  ok(!parsePmset("Assertion status system-wide:\n   PreventUserIdleSystemSleep    0\n   pid 5(powerd): PreventSystemSleep named: charging\n"), "pmset quiet");
  ok(parsePeak("peak=0.0420\r\n") && !parsePeak("peak=0\n") && !parsePeak("nodevice") && !parsePeak("error=boom") && !parsePeak(""), "windows peak");
  ok(parseSinks("Sink #0\n\tState: RUNNING\n\tName: alsa_output") && !parseSinks("Sink #0\n\tState: SUSPENDED\n") && !parseSinks("Sink #0\n\tState: IDLE\n"), "sink states");
  ok(!parseSinks("Description: State: RUNNING out loud"), "only a State line counts");
  ok(wakeVerdict({ strict: true, playing: true, idleS: 1 }).ok === false, "playing sound");
  ok(wakeVerdict({ strict: true, playing: false, idleS: 400 }).ok === false, "away");
  ok(wakeVerdict({ strict: true, playing: false, idleS: 10 }).ok === true, "present and quiet");
  ok(wakeVerdict({ strict: false, playing: true, idleS: 4000 }).ok === true, "switched off");
}
