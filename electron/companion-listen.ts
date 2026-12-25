// The wake-word listener (pii/listen.py): its own process, started only when "Listen for my name" is on and the
// local recogniser is installed. Audio never leaves the computer; the only thing that comes back is the name heard.
import { OS, PY } from "./platform.js";
import { startTap, stopTap } from "./companion-tap.js";
import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const base = join(homedir(), ".local", "share", "claude-companion", "listen");
const libs = join(base, "libs");
const script = join(import.meta.dirname, "..", "..", "pii", "listen.py");

export type ListenState = "off" | "missing" | "starting" | "listening" | "paused" | "error";

export function modelDir(): string | null {
  try {
    const d = readdirSync(base).find((n) => /^vosk-model/.test(n));
    return d ? join(base, d) : null;
  } catch {
    return null;
  }
}
export const listenInstalled = () => existsSync(join(libs, "vosk")) && modelDir() !== null;

/** Up to five names, letters only, 2-20 characters, lower case, no repeats. */
export function cleanNames(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  return [...new Set(raw.toLowerCase().split(/[,\s]+/).filter((n) => /^[a-z]{2,20}$/.test(n)))].slice(0, 5);
}

/** The names the recogniser's vocabulary contains: a name outside it can never be heard. */
export function usableNames(names: string[]): Promise<string[]> {
  const model = modelDir();
  if (!names.length || !model) return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(PY, ["-B", script, "names", "--libs", libs, "--model", model, ...names], { timeout: 30_000 }, (err, out) => {
      try { resolve(err ? [] : (JSON.parse(out) as string[]).filter((n) => names.includes(n))); } catch { resolve([]); }
    });
  });
}

let proc: ChildProcessByStdio<Writable, Readable, null> | null = null;
let state: ListenState = "off";
let want: string[] = [];
let tries = 0;
let retry: NodeJS.Timeout | null = null;
let onWake: (name: string) => void = () => {};
let onState: () => void = () => {};

// macOS has no arecord: the app captures the microphone (companion-tap.ts) and writes the audio to the listener's fd 3
const useTap = OS === "darwin";
const spawnArgs = (names: string[], model: string) => ["-B", script, "serve", "--names", names.join(","), "--libs", libs, "--model", model, ...(useTap ? ["--audio-fd", "3"] : [])];
const spawnOpts = { stdio: (useTap ? ["pipe", "pipe", "ignore", "pipe"] : ["pipe", "pipe", "ignore"]) as ["pipe", "pipe", "ignore"] };
/** Sends the microphone to `child` until stopTap(). Resolves with an error text if the microphone could not be opened. */
export function feedMicrophone(child: ChildProcessByStdio<Writable, Readable, null>) {
  const audio = child.stdio[3] as Writable | undefined;
  audio?.on("error", () => {});
  return startTap((chunk) => { if (audio && !audio.destroyed && audio.writableLength < 64_000) audio.write(chunk); }); // a slow listener drops audio, never piles it up
}
const set = (s: ListenState) => {
  if (s === state) return;
  state = s;
  onState();
  if (!useTap) return;
  if (s === "listening" && proc) { // the microphone is open exactly while the name is being listened for
    const mine = proc;
    void feedMicrophone(mine).then((r) => { if (r.error && r.error !== "stopped" && proc === mine) { proc = null; mine.kill(); set("error"); } });
  } else stopTap();
};
export const listenState = () => state;

export function listenHooks(wake: (name: string) => void, changed: () => void) {
  onWake = wake;
  onState = changed;
}

function spawnListener() {
  const model = modelDir();
  if (!want.length || !model) return set("missing");
  set("starting");
  const child = spawn(PY, spawnArgs(want, model), spawnOpts);
  proc = child;
  child.stdin.on("error", () => {});
  child.on("error", () => { // python3 could not start: "exit" never comes
    if (proc !== child) return;
    proc = null;
    set("error");
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (proc !== child) return; // a listener that was stopped (or replaced) says nothing more
    try {
      const m = JSON.parse(line) as { ready?: boolean; wake?: string; error?: string };
      if (m.ready) { tries = 0; set("listening"); }
      else if (m.wake) { set("paused"); onWake(m.wake); } // the listener has let go of the microphone itself
      else if (m.error) set("error");
    } catch {}
  });
  child.on("exit", (code) => {
    if (proc !== child) return; // stopped on purpose
    proc = null;
    if (code === 3 || code === 4) return set("missing");
    if (code === 5 || code === 2) return set("error"); // no microphone, or no usable name: trying again changes nothing
    if (tries >= 3) return set("error");
    set("starting");
    retry = setTimeout(spawnListener, [2000, 5000, 15000][tries++]); // a crash: a few tries, then it stays off
  });
}

/** The name test in Settings: listens for up to `ms` for any of `names` with a throwaway listener, then lets go of the microphone. */
export function calibrate(names: string[], ms = 10_000): Promise<{ heard?: string; error?: string }> {
  const model = modelDir();
  if (!model || !listenInstalled()) return Promise.resolve({ error: "The local listener is not installed yet." });
  return new Promise((resolve) => {
    const child = spawn(PY, spawnArgs(names, model), spawnOpts);
    let done = false;
    const end = (r: { heard?: string; error?: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (useTap) stopTap();
      try { child.stdin.write('{"quit": true}\n'); child.stdin.end(); } catch {}
      setTimeout(() => child.kill(), 500).unref();
      resolve(r);
    };
    const timer = setTimeout(() => end({}), ms);
    child.stdin.on("error", () => {});
    child.on("error", () => end({ error: "The listener could not start." }));
    child.on("exit", () => end({ error: "The listener stopped (is the microphone free?)." }));
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const m = JSON.parse(line) as { ready?: boolean; wake?: string; error?: string };
        if (m.ready && useTap) void feedMicrophone(child).then((r) => { if (r.error && r.error !== "stopped") end({ error: r.error }); });
        else if (m.wake) end({ heard: m.wake }); else if (m.error) end({ error: m.error });
      } catch {}
    });
  });
}

export function startListening(names: string[]) {
  if (proc && names.join() === want.join()) return;
  stopListening();
  want = names;
  tries = 0;
  if (!listenInstalled() || !names.length) return set(listenInstalled() ? "off" : "missing");
  spawnListener();
}

export function stopListening() {
  if (retry) clearTimeout(retry);
  retry = null;
  const p = proc;
  proc = null;
  if (p) {
    try { p.stdin.write('{"quit": true}\n'); p.stdin.end(); } catch {}
    setTimeout(() => p.kill(), 500).unref(); // it ends by itself; this is the backstop
  }
  want = [];
  set("off");
}

export function pauseListening() {
  if (proc && state === "listening") { proc.stdin.write('{"pause": true}\n'); set("paused"); }
}
export function resumeListening() {
  if (proc && state === "paused") { proc.stdin.write('{"resume": true}\n'); set("listening"); }
}
