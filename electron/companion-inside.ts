// "find the pdf that mentions Lyapunov": asks the index this computer already keeps of its own files (GNOME's LocalSearch, or
// Spotlight on a Mac) which documents contain the words. Dom reads no file and builds no index; it gets file names back, never text.
// Hidden folders, code dependencies and anything under a folder called Confidential are dropped before a result is shown or counted.
import { lstat, realpath } from "node:fs/promises";
import { basename, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ext, kindOf, runs, secretPath, SKIP, takeTime, type Found } from "./companion-files.js";
import type { OS } from "./platform.js";

export type Inside = { words: string[]; exts: string[]; from: number; to: number };
export type Run = (cmd: string, args: string[]) => Promise<string>;

/** A kind of file, then "mentions" or "contains", then the words; or "search my documents for …". Anything else is not ours. */
export function parseInside(raw: string, now = Date.now()): Inside | null {
  let t = raw.toLowerCase().trim().replace(/[?!"“”']+/g, " ").replace(/[.,]+( |$)/g, " ").replace(/\s+/g, " ").replace(/^(?:please|can you|could you) /, "").trim();
  if (t.length > 160) return null;
  let from: number, to: number;
  ({ t, from, to } = takeTime(t, now));
  t = t.replace(/\s+/g, " ").trim();
  const m = t.match(/^(?:find|look for|locate|show me|show|which|what|where is|where are) (?:me )?(?:the |a |an |any |all |my |all my )?([a-z]+)(?: documents?| files?)? (?:(?:that|which|where i|i) )?(?:mentions?|mentioned|contains?|containing|mentioning|says?|with the words?) (.+)$/)
    ?? t.match(/^search (?:in |inside |through )?(?:all )?(?:my |the )?([a-z]+)(?: documents?| files?)? for (.+)$/);
  const exts = m && kindOf(m[1]!);
  if (!m || !exts) return null;
  // letters and digits only: the words go into a query, so nothing in them can be read as part of one
  const words = m[2]!.normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !/^(the|a|an|and|or|of|in|on|word|words)$/.test(w));
  return words.length && words.length <= 6 ? { words, exts, from, to } : null;
}

/** The question in SPARQL. The words are letters and digits only (parseInside), so they cannot leave the quotes. */
export const sparql = ({ words, exts, from, to }: Inside) => {
  const day = (op: string, at: number) => (at > 0 && Number.isFinite(at) ? ` FILTER(?at ${op} "${new Date(at).toISOString()}"^^xsd:dateTime)` : "");
  const kind = exts.length ? ` FILTER(REGEX(LCASE(STR(?url)), "[.](${exts.join("|")})$"))` : ""; // here and not only afterwards, so the limit counts files that fit
  return `SELECT ?url WHERE { GRAPH tracker:Documents { ?doc fts:match "${words.join(" ")}" ; nie:isStoredAs ?url } . GRAPH tracker:FileSystem { ?url nfo:fileLastModified ?at } FILTER(!CONTAINS(LCASE(STR(?url)), "/confidential/"))${kind}${day(">=", from)}${day("<", to)} } ORDER BY DESC(?at) LIMIT 2000`;
};
export const spotlight = (words: string[]) => words.map((w) => `kMDItemTextContent == "${w}*"cdw`).join(" && ");

async function ask(f: Inside, os: OS, home: string, run: Run): Promise<string[] | null> {
  if (os === "darwin") return (await run("mdfind", ["-0", "-onlyin", home, spotlight(f.words)])).split("\0").filter(Boolean);
  if (os !== "linux") return null;
  for (const [cmd, service] of [["tinysparql", "org.freedesktop.LocalSearch3"], ["tracker3", "org.freedesktop.Tracker3.Miner.Files"]] as const) try {
    const out = await run(cmd, [cmd === "tracker3" ? "sparql" : "query", "--dbus-service=" + service, "--query=" + sparql(f)]);
    return [...out.matchAll(/file:\/\/\/\S+/g)].map((m) => { try { return fileURLToPath(m[0]); } catch { return ""; } }).filter(Boolean);
  } catch {} // not this desktop's index: try the older name
  return null;
}

/** null: this computer has no index Dom can ask. */
export async function findInside(f: Inside, os: OS, home: string, run: Run, max = 5): Promise<Found[] | null> {
  let paths: string[] | null;
  try { paths = await ask(f, os, home, run); } catch { return null; }
  if (!paths) return null;
  const hits: Found[] = [], real = await realpath(home).catch(() => home);
  for (const path of new Set(paths)) {
    const root = [home, real].find((h) => path.startsWith(h + sep)), name = basename(path);
    if (!root) continue; // only your own home folder, whatever the index holds
    const rel = path.slice(root.length + 1).split(sep);
    if (secretPath(path) || rel.some((p, i) => p.startsWith(".") || (i < rel.length - 1 && SKIP.has(p.toLowerCase()))) || (os === "darwin" && rel[0] === "Library")) continue;
    if (runs(name) || (f.exts.length && !f.exts.includes(ext(name)))) continue;
    if (secretPath(await realpath(path).catch(() => "Confidential"))) continue; // a link that leads into one, or a file that is gone
    const st = await lstat(path).catch(() => null);
    if (st?.isFile() && st.mtimeMs >= f.from && st.mtimeMs < f.to) hits.push({ path, name, at: st.mtimeMs });
  }
  return hits.sort((a, b) => b.at - a.at).slice(0, max);
}

/** Is there an index to ask? (for "check yourself"; asks for nothing of yours) */
export async function hasIndex(os: OS, run: Run): Promise<boolean> {
  try {
    if (os === "darwin") return /Indexing enabled/.test(await run("mdutil", ["-s", "/System/Volumes/Data"]));
    return os === "linux" && (await ask({ words: ["qzxqzxqzx"], exts: [], from: 0, to: 0 }, os, "/", run)) !== null;
  } catch { return false; }
}
