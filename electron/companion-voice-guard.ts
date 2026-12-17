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

/** Is this computer playing sound? Linux only (PulseAudio or PipeWire through pactl); elsewhere "unknown" counts as no. */
export function soundPlaying(): Promise<boolean> {
  if (OS !== "linux") return Promise.resolve(false);
  // "State: RUNNING" is English only in the C locale, so the locale is fixed
  return new Promise((resolve) =>
    execFile("pactl", ["list", "sinks"], { timeout: 1500, env: { ...process.env, LC_ALL: "C" } },  (err, out) => resolve(!err && parseSinks(String(out)))));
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
  ok(parseSinks("Sink #0\n\tState: RUNNING\n\tName: alsa_output") && !parseSinks("Sink #0\n\tState: SUSPENDED\n") && !parseSinks("Sink #0\n\tState: IDLE\n"), "sink states");
  ok(!parseSinks("Description: State: RUNNING out loud"), "only a State line counts");
  ok(wakeVerdict({ strict: true, playing: true, idleS: 1 }).ok === false, "playing sound");
  ok(wakeVerdict({ strict: true, playing: false, idleS: 400 }).ok === false, "away");
  ok(wakeVerdict({ strict: true, playing: false, idleS: 10 }).ok === true, "present and quiet");
  ok(wakeVerdict({ strict: false, playing: true, idleS: 4000 }).ok === true, "switched off");
}
