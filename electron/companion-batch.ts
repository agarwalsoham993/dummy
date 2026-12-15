// "Run on a folder": starts pii/batch.py as its own process (so a long run never blocks the chat), relays its progress
// lines to the chat's work log, and can stop it. The keys go to it over stdin only, like for the brain.
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";

export const BATCH_TASKS = { summarize: "Summaries", flashcards: "Flashcards", deadlines: "Deadlines" } as const;
export type BatchTask = keyof typeof BATCH_TASKS;
export interface BatchProgress { id: string; text: string; state: "run" | "ok" | "fail" | "info" }
export interface BatchEnd { done?: number; failed?: number; skipped?: number; left?: number; paused?: string; stopped?: boolean; folder?: string; error?: string }

/** A folder path is refused here as well as in batch.py: nothing named Confidential is ever a source or a destination. */
export function allowedFolder(p: string): boolean {
  const named = (q: string) => q.split(/[\\/]/).some((x) => x.toLowerCase() === "confidential");
  try { return !named(p) && !named(realpathSync(p)); } catch { return false; } // the path as given AND where it really leads
}

export function startBatch(o: {
  python: string; script: string; config: object; src: string; out: string; task: BatchTask;
  onProgress: (e: BatchProgress) => void; env?: NodeJS.ProcessEnv;
}): { stop: () => void; done: Promise<BatchEnd> } {
  const child = spawn(o.python, ["-B", o.script, "run"], { env: { ...process.env, ...o.env } });
  let end: BatchEnd | null = null, buf = "", err = "";
  child.stderr.on("data", (c) => { err = (err + c).slice(-300); });
  child.stdin.on("error", () => {});
  child.stdout.on("data", (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        if (m.end) end = m.end as BatchEnd; else if (typeof m.text === "string") o.onProgress({ id: String(m.id), text: m.text, state: m.state });
      } catch { /* not ours */ }
    }
  });
  const done = new Promise<BatchEnd>((resolve) => {
    child.on("error", (e) => resolve({ error: "Could not start: " + e.message }));
    child.on("close", () => resolve(end ?? { error: "The batch stopped unexpectedly." + (err ? " " + err.trim().split("\n").pop() : "") }));
  });
  child.stdin.write(JSON.stringify({ config: o.config, src: o.src, out: o.out, task: o.task }) + "\n");
  return {
    done,
    stop() {
      child.stdin.write(JSON.stringify({ cancel: true }) + "\n"); // it finishes or abandons the current file, saves, and ends
      // it ends by itself between files; if one file is stuck in a slow read, SIGKILL after 15 s (the pid is ours; the checkpoint is
      // written with an atomic rename, so a kill never leaves it half written). The run is reported as stopped, not as a crash.
      const t = setTimeout(() => { if (child.exitCode === null) { end ??= { done: 0, failed: 0, skipped: 0, left: 0, stopped: true } as BatchEnd; child.kill("SIGKILL"); } }, 15000);
      t.unref();
    },
  };
}
