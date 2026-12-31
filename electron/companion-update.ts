// "check for updates" and "update yourself". GitHub is asked only when you type it, with nothing but the version you have; there is no
// background check. The update is the same install script as the line in the README, taken at one exact commit: the one the card named.
import type { OS } from "./platform.js";

export const REPO = process.env.CLAWD_REPO?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] ?? "agarwalsoham993/dummy"; // the installer's own settings for forks
export const BRANCH = /^[\w./-]{1,80}$/.test(process.env.CLAWD_REF ?? "") ? process.env.CLAWD_REF! : "mac";
const RAW = `https://raw.githubusercontent.com/${REPO}`;
export const installLine = (os: OS) => (os === "win32" ? `irm ${RAW}/${BRANCH}/install.ps1 | iex` : `curl -fsSL ${RAW}/${BRANCH}/install.sh | sh`);

export function parseUpdate(raw: string): "check" | "update" | null {
  const t = raw.trim().toLowerCase().replace(/[?.!]+$/, "").replace(/\s+/g, " ").replace(/^(?:please|hey dom,?|dom,?) /, "").replace(/,? please$/, "");
  if (/^(?:\/update|check for (?:an )?updates?|(?:is there|are there) (?:a |any )?(?:new|newer) (?:version|dom|updates?)(?: of (?:dom|you))?|(?:is there|are there) (?:an |any )?updates?|are you up to date|what version are you|what'?s new)$/.test(t)) return "check";
  return /^(?:update (?:yourself|dom|now)|install the updates?)$/.test(t) ? "update" : null;
}

export type News = { state: "newest" | "restart" | "behind" | "other"; sha: string; changes: string[]; count: number };
type Get = (url: string, accept: string) => Promise<{ status: number; text: string }>;
const BUSY = (status: number) => status === 403 || status === 429; // 60 questions an hour for one network address: a university or an office shares it
const subject = (m: string) => m.split("\n")[0]!.replace(/\s*\[skip ci\]/g, "").replace(/[\u0000-\u001f*_`[\]<>]/g, " ").trim().slice(0, 160);
const listed = (l: string) => l && !/^docs\b/i.test(l);
/** The same answer from the branch's public feed (its last 20 changes), which has no such limit. */
async function fromFeed(running: string, onDisk: string, get: Get): Promise<News> {
  const r = await get(`https://github.com/${REPO}/commits/${BRANCH}.atom`, "application/atom+xml");
  const text = (x: string) => x.replace(/&(lt|gt|quot|#39|amp);/g, (_, k: string) => ({ lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" })[k]!);
  const all = r.status === 200 ? [...r.text.matchAll(/<id>[^<]*Commit\/([0-9a-f]{40})<\/id>[\s\S]*?<title>\s*([\s\S]*?)\s*<\/title>/g)].map((m) => ({ sha: m[1]!, line: subject(text(m[2]!)) })) : [];
  if (!all.length) throw new Error("GitHub wants a pause (too many questions from this network). Try again in an hour");
  const at = (v: string) => (/^[0-9a-f]{7,40}$/.test(v) ? all.findIndex((c) => c.sha.startsWith(v)) : -1), sha = all[0]!.sha, n = at(onDisk);
  return { sha, state: at(running) === 0 ? "newest" : n === 0 ? "restart" : n > 0 ? "behind" : "other", count: Math.max(n, 0), changes: all.slice(0, Math.max(n, 0)).map((c) => c.line).filter(listed).slice(0, 6) };
}
/** What GitHub says about `running`. `onDisk` is the installed version, which is newer than the running one after an update that was not followed by a restart. */
export async function lookForUpdate(running: string, onDisk: string, get: Get): Promise<News> {
  const api = `https://api.github.com/repos/${REPO}`, head = await get(`${api}/commits/${encodeURIComponent(BRANCH)}`, "application/vnd.github.sha"), sha = head.text.trim();
  if (BUSY(head.status)) return fromFeed(running, onDisk, get);
  if (head.status !== 200 || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`GitHub answered ${head.status}`);
  const is = (v: string) => /^[0-9a-f]{7,40}$/.test(v) && sha.startsWith(v);
  if (is(running)) return { state: "newest", sha, changes: [], count: 0 };
  if (is(onDisk)) return { state: "restart", sha, changes: [], count: 0 };
  if (!/^[0-9a-f]{7,40}$/.test(onDisk)) return { state: "other", sha, changes: [], count: 0 };
  const r = await get(`${api}/compare/${onDisk}...${sha}`, "application/vnd.github+json");
  if (BUSY(r.status)) return fromFeed(running, onDisk, get);
  let d: { status?: string; ahead_by?: number; commits?: { commit?: { message?: string } }[] } = {};
  if (r.status === 200) try { d = JSON.parse(r.text); } catch {}
  if (d.status !== "ahead") return { state: "other", sha, changes: [], count: 0 }; // a version of your own, or one GitHub does not know
  const lines = (d.commits ?? []).map((c) => subject(String(c.commit?.message ?? ""))).filter(listed);
  return { state: "behind", sha, changes: lines.reverse().slice(0, 6), count: Number(d.ahead_by) || lines.length };
}

/** `canSelf`: this Dom was put here by the install script, on a system where it can replace itself. */
export function sayNews(n: News, running: string, os: OS, canSelf: boolean): string {
  const mine = running || "unknown", newest = n.sha.slice(0, 7), line = "\n\n```\n" + installLine(os) + "\n```";
  if (n.state === "newest") return `You have the newest Dom (${newest}).`;
  if (n.state === "restart") return `The newest Dom (${newest}) is already installed, but an older one (${mine}) is still running. Quit Dom and open it again.`;
  if (n.state === "other") return `The newest Dom is ${newest}; this one is ${mine}, which I cannot compare with it (a copy of your own?). To install the newest:` + line;
  return `### A newer Dom is ready\nYou have ${mine}; the newest is ${newest}, ${n.count} change${n.count === 1 ? "" : "s"} later.` + (n.changes.length ? "\n\n" + n.changes.map((c) => "- " + c).join("\n") : "") +
    (canSelf ? "\n\nType *update yourself* and I do it: your chats, settings and keys stay." : "\n\nTo update, paste this into " + (os === "win32" ? "PowerShell" : "a terminal") + " (your chats, settings and keys stay):" + line);
}

/** The program that runs the install script at exactly `sha` (CLAWD_SHA, which the script forgets before it opens Dom: a Mac hands the script's settings on to it), for the copy in `base`/app. curl must succeed before anything runs: a pipe would hide its failure. */
export const updateCommand = (sha: string, base: string) => ({
  cmd: "/bin/sh", args: ["-c", 's=$(curl -fsSL --retry 3 "$1") && printf "%s\\n" "$s" | sh', "sh", `${RAW}/${sha}/install.sh`],
  env: { CLAWD_SHA: sha, CLAWD_HOME: base, CLAWD_REPO: `https://github.com/${REPO}.git` },
});
