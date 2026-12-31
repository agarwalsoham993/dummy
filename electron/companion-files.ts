// Files, without AI: find one by what you remember (kind, a word in its name, when),
// and tidy the Downloads folder with a preview and an undo (contents are only compared, to spot exact copies). Hidden folders, code dependencies and anything called
// Confidential are never entered. Tidy only ever MOVES files, inside Downloads, never over another file, never deletes.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync, type Stats } from "node:fs";
import { constants, copyFile, link, lstat, mkdir, readdir, realpath, rmdir, unlink, utimes } from "node:fs/promises";
import { basename, dirname, extname, join, sep } from "node:path";
import { CHATS_DIR } from "./companion-log.js";

const DAY = 864e5;
const KINDS: Record<string, string> = {
  Documents: "pdf doc docx odt rtf txt md epub tex pages", Slides: "ppt pptx odp key", Spreadsheets: "xls xlsx ods csv tsv numbers",
  Images: "jpg jpeg png gif webp svg heic bmp tiff avif", Videos: "mp4 mkv mov avi webm m4v", Audio: "mp3 wav flac m4a ogg opus aac",
  Archives: "zip rar 7z tar gz tgz xz bz2 zst", Installers: "deb rpm appimage dmg exe msi pkg iso run flatpakref",
};
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([k, v]) => v.split(" ").map((x) => [x, k] as const)));
const WORDS: [RegExp, string[]][] = [ // how people name a kind of file
  [/^pdfs?$/, ["pdf"]], [/^(word )?doc(ument)?s?$/, KINDS.Documents!.split(" ")], [/^(slides?|presentations?|powerpoints?|decks?|ppts?)$/, [...KINDS.Slides!.split(" "), "pdf"]], [/^(spreadsheets?|excels?|sheets?|csvs?)$/, KINDS.Spreadsheets!.split(" ")],
  [/^(photos?|pictures?|images?|pics?|screenshots?)$/, KINDS.Images!.split(" ")], [/^videos?$/, KINDS.Videos!.split(" ")], [/^(songs?|audio|recordings?)$/, KINDS.Audio!.split(" ")], [/^(zips?|archives?)$/, KINDS.Archives!.split(" ")], [/^(files?|downloads?)$/, []],
];
const RUNS = /\.(desktop|sh|bash|exe|bat|cmd|ps1|msi|appimage|run|deb|rpm|jar|app|pkg|dmg|scr|vbs|vbe|js|jse|wsf|wsh|hta|reg|com|pif|cpl|pyw|lnk|url)$/i; // a click opens what was found: never something that runs
export const SKIP = new Set(["node_modules", "__pycache__", "venv", "site-packages", "dist", "build", "target", "snap", "vendor"]);
/** The endings behind a word for a kind of file ("pdf", "slides"); [] = any file; null = not such a word. */
export const kindOf = (w: string): string[] | null => WORDS.find(([re]) => re.test(w))?.[1] ?? null;
const secret = (name: string) => name.toLowerCase() === "confidential";
export const secretPath = (p: string) => p.split(/[\\/]/).some(secret);
export const runs = (n: string) => RUNS.test(n) || (process.platform === "win32" && /\.py$/i.test(n)); // a double click runs it there; elsewhere it opens in an editor
export const ext = (n: string) => extname(n).slice(1).toLowerCase();

// ---------- find ----------
export type Find = { words: string[]; exts: string[]; from: number; to: number; latest: boolean; shots: boolean; where?: "downloads" };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const FILLER = new Set("the a an my that this i of about on for with from in to called named and it was is some any had have got downloaded saved made wrote opened edited took".split(" "));

/** Takes "from last week", "yesterday", "in march" out of a sentence: what is left, and the span it named (from 0 = any time). */
export function takeTime(t: string, now: number): { t: string; from: number; to: number } {
  const d = new Date(now), midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), monday = midnight - ((d.getDay() + 6) % 7) * DAY;
  let from = 0, to = Infinity;
  const cut = (re: RegExp, f: (m: RegExpMatchArray) => [number, number]) => { const x = t.match(re); if (x && !from) { [from, to] = f(x); t = t.replace(x[0], " "); } };
  cut(/\b(?:from |since )?yesterday\b/, () => [midnight - DAY, midnight]);
  cut(/\b(?:from )?today\b/, () => [midnight, Infinity]);
  cut(/\b(?:from |in )?(?:the )?last (\d{1,3}) (day|week|month)s?\b/, (x) => [midnight - Number(x[1]) * { day: 1, week: 7, month: 30 }[x[2] as "day"] * DAY, Infinity]);
  cut(/\b(?:from |in )?this week\b/, () => [monday, Infinity]);
  cut(/\b(?:from |in )?last week\b/, () => [monday - 7 * DAY, monday]);
  cut(/\b(?:from |in )?this month\b/, () => [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), Infinity]);
  cut(/\b(?:from |in )?last month\b/, () => [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime()]);
  cut(new RegExp(`\\b(?:from|in) (${MONTHS.join("|")})\\b`), (x) => { const i = MONTHS.indexOf(x[1]!), y = d.getFullYear() - (i > d.getMonth() ? 1 : 0); return [new Date(y, i, 1).getTime(), new Date(y, i + 1, 1).getTime()]; });
  return { t, from, to };
}

/** "find the pdf about thermodynamics from last week", "where is my latest screenshot". Needs a word for a kind of file, else it is not ours. */
export function parseFind(raw: string, now = Date.now()): Find | null {
  let t = raw.toLowerCase().trim().replace(/[?.!,"']+/g, " ").replace(/\s+/g, " ").trim();
  let m = t.match(/^(?:please |can you |could you )?(?:find|look for|locate|where(?: is|'?s| are)|show me) (?:me )?(.{3,150})$/);
  if (!m || /^(how|what|why|when|who|if|whether)\b/.test(m[1]!) || /\bhttps?:|\b(on|in) (the |this |my )?(page|screen|site|website|internet|web|email|inbox|browser|repo|code)\b/.test(t)) return null;
  t = m[1]!;
  let from: number, to: number;
  ({ t, from, to } = takeTime(t, now));
  const latest = /\b(latest|newest|most recent|last|recent)\b/.test(t);
  t = t.replace(/\b(latest|newest|most recent|last|recent)\b/g, " ");
  let exts: string[] | null = null, shots = false, where: "downloads" | undefined;
  const words: string[] = [];
  for (const w of t.split(" ").filter(Boolean)) {
    const k: [RegExp, string[]] | undefined = exts === null || w.startsWith("download") ? WORDS.find(([re]) => re.test(w)) : undefined;
    if (k) { if (exts === null || !exts.length) exts = k[1]; if (/^screenshot/.test(w)) shots = true; if (/^downloads?$/.test(w)) where = "downloads"; }
    else if (!FILLER.has(w) && w !== "word") words.push(w);
  }
  if (exts === null || words.length > 5 || (!words.length && !latest && !from)) return null; // no kind of file named, or nothing to go on
  return { words, exts, from, to, latest, shots, ...(where ? { where } : {}) };
}

export type Found = { path: string; name: string; at: number };
/** Looks through `roots`, nearest folders first, and `then` only if that was not enough; a few seconds at most. Names and dates only. */
export async function findFiles(f: Find, roots: string[], o: { max?: number; ms?: number; limit?: number; then?: string[] } = {}): Promise<{ hits: Found[]; cut: boolean }> {
  const until = Date.now() + (o.ms ?? 4000), limit = o.limit ?? 1_000_000, plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const want = f.words.map(plain), hits: (Found & { score: number })[] = [], seen = new Set<string>();
  let looked = 0, cut = false;
  const spent = () => looked >= limit || Date.now() >= until;
  const enter = async ({ dir, depth }: { dir: string; depth: number }) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    if (depth === 0 && (secretPath(dir) || secretPath(await realpath(dir).catch(() => "")))) return; // a folder that is, or leads into, a Confidential one
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (spent()) { cut = true; return; } // also in the middle of one huge folder
      looked++;
      if (e.name.startsWith(".") || secret(e.name) || e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (depth < 8 && !SKIP.has(e.name.toLowerCase())) queue.push({ dir: join(dir, e.name), depth: depth + 1 }); continue; }
      if (!e.isFile() || runs(e.name) || (f.exts.length && !f.exts.includes(ext(e.name)))) continue;
      const name = plain(e.name), folder = plain(basename(dir));
      if (f.shots && !/screen ?-?_?shot|screen ?capture|bildschirmfoto|captura/.test(name + " " + folder)) continue;
      const score = want.reduce((n, w) => n + (name.includes(w) ? 2 : folder.includes(w) ? 1 : 0), 0);
      if (want.length && score < want.length) continue; // most of the words must be there
      const st = await lstat(join(dir, e.name)).catch(() => null);
      if (!st || st.mtimeMs < f.from || st.mtimeMs >= f.to) continue;
      hits.push({ path: join(dir, e.name), name: e.name, at: st.mtimeMs, score });
    }
  };
  const sweep = async () => { while (queue.length && !spent()) await Promise.all(queue.splice(0, 32).map(enter)); };
  // your own folders first; the rest of the home folder only when they do not hold enough
  const queue: { dir: string; depth: number }[] = [];
  for (const group of o.then ? [roots, o.then] : [roots]) {
    queue.push(...group.map((dir) => ({ dir, depth: 0 })));
    await sweep();
    if (hits.length >= (o.max ?? 5)) break;
  }
  hits.sort((a, b) => (f.latest ? 0 : b.score - a.score) || b.at - a.at);
  return { hits: hits.slice(0, o.max ?? 5).map(({ score: _s, ...h }) => h), cut: cut || queue.length > 0 };
}

// ---------- tidy Downloads ----------
export const parseTidy = (raw: string): "tidy" | "undo" | null => {
  const t = raw.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/^please /, "").replace(/ please$/, "");
  if (/^(?:tidy|clean|organi[sz]e|sort)(?: up)? (?:my |the )?downloads(?: folder)?$/.test(t) || t === "/tidy") return "tidy";
  return /^(?:undo (?:the )?tidy(?:ing)?|untidy|put (?:my |the )?downloads back)$/.test(t) ? "undo" : null;
};
/** The Downloads folder, and never a wider one: some systems answer with the home folder when none is configured. */
export const downloadsDir = (told: string, home: string) => (told.startsWith(home + sep) || (told && !home.startsWith(told)) ? told : join(home, "Downloads"));
type Id = { size: number; mtime: number; ino: number; born?: number }; // which file it was, so another one under the same name is never moved in its place
type Move = { from: string; to: string; id: Id };
const idFrom = (s: Stats): Id => ({ size: s.size, mtime: s.mtimeMs, ino: s.ino, born: s.birthtimeMs });
const idOf = async (p: string): Promise<Id | null> => { const s = await lstat(p).catch(() => null); return s?.isFile() ? idFrom(s) : null; };
export type Plan = { dir: string; moves: Move[]; counts: Record<string, number>; dupBytes: number; left: number };

const hash = (p: string) => new Promise<string>((resolve, reject) => { const h = createHash("sha256"); createReadStream(p).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex"))); });
/** What would move where. Only loose files in the folder itself: not folders, not unfinished downloads, not what arrived in the last hour. */
export async function planTidy(dir: string, now = Date.now()): Promise<Plan> {
  const files: { name: string; size: number; at: number; id: Id }[] = [];
  let left = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isFile() || e.name.startsWith(".")) continue;
    const st = await lstat(join(dir, e.name)).catch(() => null);
    if (!st) continue;
    if (/\.(crdownload|part|partial|download|tmp)$/i.test(e.name) || now - Math.max(st.mtimeMs, st.ctimeMs) < 3600_000) { left++; continue; }
    files.push({ name: e.name, size: st.size, at: st.mtimeMs, id: idFrom(st) });
  }
  // exact copies: the same size first, then the same content; the one with the plainest name stays an original
  const dup = new Set<string>(), sizes = Map.groupBy(files.filter((f) => f.size > 0 && KIND_OF.has(ext(f.name))), (f) => f.size);
  let dupBytes = 0, budget = 2e9; // at most 2 GB are read for this
  for (const same of sizes.values()) {
    if (same.length < 2 || (budget -= same.length * same[0]!.size) < 0) continue;
    const by = new Map<string, typeof same>();
    for (const f of same) { const h = await hash(join(dir, f.name)).catch(() => ""); if (h) by.set(h, [...(by.get(h) ?? []), f]); }
    for (const g of by.values()) for (const f of g.sort((a, b) => a.name.length - b.name.length || a.at - b.at).slice(1)) { dup.add(f.name); dupBytes += f.size; }
  }
  const moves: Plan["moves"] = [], counts: Record<string, number> = {}, taken = new Set<string>();
  for (const f of files) {
    const kind = KIND_OF.get(ext(f.name)), to = kind && dup.has(f.name) ? "Duplicates" : kind;
    if (!to) { left++; continue; } // a kind Dom does not know stays where it is, a copy or not
    const stem = f.name.slice(0, f.name.length - extname(f.name).length);
    let target = join(dir, to, f.name);
    for (let i = 1; existsSync(target) || taken.has(target); i++) target = join(dir, to, `${stem} (${i})${extname(f.name)}`);
    taken.add(target);
    moves.push({ from: join(dir, f.name), to: target, id: f.id });
    counts[to] = (counts[to] ?? 0) + 1;
  }
  return { dir, moves, counts, dupBytes, left };
}
const mb = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : n >= 1e6 ? Math.round(n / 1e6) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB");
export const sayPlan = (p: Plan) => `Move ${p.moves.length} file${p.moves.length === 1 ? "" : "s"} into folders inside Downloads:\n` +
  Object.entries(p.counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `• ${k}: ${n}${k === "Duplicates" ? ` (exact copies, ${mb(p.dupBytes)}; check and delete them yourself)` : ""}`).join("\n") +
  (p.left ? `\n${p.left} stay where they are (new, unfinished or an unknown kind).` : "") + `\nNothing is deleted or replaced. “undo tidy” puts it all back.`;

/** A move that can never replace a file: the new name is created only if it is free (a hard link, then the old name goes). */
async function moveSafe(from: string, to: string) {
  try { await link(from, to); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EOPNOTSUPP" && code !== "ENOSYS" && code !== "EMLINK") throw e; // EEXIST included: taken meanwhile
    const st = await lstat(from); // a disk without hard links (FAT, some network shares): copied under a name that must be free, then the old one goes
    await copyFile(from, to, constants.COPYFILE_EXCL);
    await utimes(to, st.atime, st.mtime).catch(() => {});
  }
  try { await unlink(from); } catch (e) { await unlink(to).catch(() => {}); throw e; } // the old name could not go: the new one goes instead, nothing is left twice
}
/** The folder a file goes to must be a real one inside `dir`: a link called "Documents" could lead anywhere. */
async function realInside(dir: string, folder: string): Promise<boolean> {
  try {
    if (folder !== dir && !(await lstat(folder)).isDirectory()) return false; // lstat: a link is not a directory
    const root = await realpath(dir), real = await realpath(folder);
    return real === root || real.startsWith(root + sep);
  } catch { return false; }
}
export const tidyFile = () => join(CHATS_DIR, "..", "tidy.json");
type Journal = { dir: string; at: number; moves: Move[] };
const readJournal = (file: string): Journal | null => { try { const j = JSON.parse(readFileSync(file, "utf8")) as Journal; return typeof j.dir === "string" && Array.isArray(j.moves) ? j : null; } catch { return null; } };
const writeJournal = (file: string, j: Journal) => { writeFileSync(file + ".tmp", JSON.stringify(j), { mode: 0o600 }); renameSync(file + ".tmp", file); };

export async function doTidy(p: Plan, file = tidyFile(), now = Date.now()): Promise<{ moved: number; failed: number }> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  writeJournal(file, { dir: p.dir, at: now, moves: p.moves }); // the way back is on disk before the first move, so a crash half way can be undone too
  let moved = 0;
  const done: Move[] = [];
  for (const m of p.moves) try {
    const is = await idOf(m.from);
    if (!is || is.size !== m.id.size || is.mtime !== m.id.mtime) continue; // changed since you saw the preview: left alone
    await mkdir(dirname(m.to), { recursive: true });
    if (!(await realInside(p.dir, dirname(m.to)))) continue;
    await moveSafe(m.from, m.to);
    done.push({ ...m, id: (await idOf(m.to)) ?? m.id });
    moved++;
  } catch {} // renamed or removed meanwhile: left alone
  writeJournal(file, { dir: p.dir, at: now, moves: done });
  return { moved, failed: p.moves.length - moved };
}
export async function undoTidy(file = tidyFile()): Promise<{ back: number; kept: number } | null> {
  const j = readJournal(file);
  if (!j?.moves.length) return null;
  const inside = (x: string) => x.startsWith(j.dir + sep) && !x.slice(j.dir.length).split(sep).includes("..");
  let back = 0;
  const stay: Move[] = [];
  for (const m of j.moves) {
    if (!inside(m.from) || !inside(m.to)) continue; // only ever within that folder
    const is = await idOf(m.to);
    if (!is) continue; // you moved or deleted it since: your choice stands
    // the same file: the same place on the disk (also when you edited it), or a faithful copy of it (a disk without links, or a crash half way)
    const same = m.id && ((is.ino && is.ino === m.id.ino && (m.id.born === undefined || is.born === m.id.born)) || // a deleted file's number goes to the next new file, so the time it was made must fit too
       (is.size === m.id.size && Math.abs(is.mtime - m.id.mtime) < 2001));
    if (!same) { stay.push(m); continue; } // another file under that name now: not ours to move
    if (!(await realInside(j.dir, dirname(m.to))) || !(await realInside(j.dir, dirname(m.from)))) { stay.push(m); continue; }
    try { await moveSafe(m.to, m.from); back++; } catch { stay.push(m); } // its old name is in use again
  }
  for (const d of new Set(j.moves.map((m) => dirname(m.to)))) if (inside(d)) await rmdir(d).catch(() => {}); // only if empty
  writeJournal(file, { ...j, moves: stay });
  return { back, kept: stay.length };
}
