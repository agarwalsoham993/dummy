// My day: deadlines, focus sessions and flashcard review. Everything here is plain logic over one local file (day.json,
// 0600): no model, no network. Dates are read by fixed rules and always echoed back in full, so a misread date is seen.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHATS_DIR } from "./companion-log.js";

export type Deadline = { id: string; what: string; at: number; timed: boolean; nudged: number; done?: number; src?: string; uid?: string }; // uid: its name in the calendar file it came from
export type Card = { id: string; q: string; a: string; box: number; due: number; first?: string; lapses: number; src?: string };
export type Focus = { start: number; end: number; on: string; quiet?: boolean }; // quiet: this session turned notification banners off
export type Store = { deadlines: Deadline[]; cards: Card[]; focus: Focus | null; log: { day: string; mins: number; on: string }[]; reviews: Record<string, number>; timers: { at: number; note: string }[] }; // timers: "remind me in 20 minutes" on macOS and Windows (Linux: systemd)
export type DayCommand =
  | { kind: "focus"; mins: number; on: string } | { kind: "unfocus" } | { kind: "today" } | { kind: "quiz" } | { kind: "learn" } | { kind: "due" } | { kind: "week" } | { kind: "calendar" } | { kind: "import"; name: string }
  | { kind: "add"; what: string; at: number; timed: boolean } | { kind: "done"; what: string } | { kind: "card"; q: string; a: string };

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const MAX_CARDS = 3000, MAX_DEADLINES = 500, NEW_PER_DAY = 15, SESSION = 20;
export const BOX_DAYS = [0, 1, 3, 7, 16, 35, 90, 180]; // a card known n times in a row comes back after this many days
const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const M = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";

export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** Midnight `n` days after the day of `t` (calendar days, so a clock change does not shift it). */
const midnight = (t: number, n = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
const id = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length.toString(36); };
const clean = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

// ---------- dates ----------
/** "friday 5pm", "tomorrow", "in 3 days", "12 jan", "2027-01-12 17:00", "8/1" (day/month). The whole text must be a date, else null. */
export function parseWhen(raw: string, now = Date.now()): { at: number; timed: boolean } | null {
  let s = raw.toLowerCase().replace(/[.,!]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s.length > 60) return null;
  let m = s.match(/^in (\d{1,3}) ?(hours?|hrs?|h|minutes?|mins?)$/);
  if (m) return { at: now + Number(m[1]) * (m[2]![0] === "h" ? HOUR : MIN), timed: true };
  let h = 23, min = 59, timed = false;
  const time = s.match(/(?:\bat )?\b(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/) ?? s.match(/(?:\bat )?\b(\d{1,2}):(\d{2})\b/) ?? s.match(/(?:\bat )?\b(noon|midnight)\b/);
  if (time) {
    timed = true;
    if (time[1] === "noon") { h = 12; min = 0; }
    else if (time[1] === "midnight") timed = false; // the end of that day, which is what the default already is
    else {
      h = Number(time[1]); min = Number(time[2] ?? 0);
      if (time[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (time[3] === "pm" ? 12 : 0); }
      if (h > 23 || min > 59) return null;
    }
    s = s.replace(time[0], " ").replace(/\s+/g, " ").trim();
  }
  s = s.replace(/^(?:on|by) /, "").replace(/^the /, "").trim();
  const today = new Date(now), y = today.getFullYear();
  const make = (yy: number, mm: number, dd: number) => { const d = new Date(yy, mm, dd, h, min); return d.getMonth() === mm && d.getDate() === dd ? d.getTime() : null; };
  const after = (n: number) => make2(midnight(now, n));
  const make2 = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, min).getTime(); };
  let at: number | null = null;
  if (!s && timed) { at = after(0); if (at <= now) at = after(1); }
  else if (/^(today|tonight)$/.test(s)) at = after(0);
  else if (/^(tomorrow|tmrw|tmr)$/.test(s)) at = after(1);
  else if (s === "day after tomorrow") at = after(2);
  else if ((m = s.match(/^in (\d{1,3}) (days?|weeks?)$/))) at = after(Number(m[1]) * (m[2]![0] === "w" ? 7 : 1));
  else if (/^end of (the |this )?week$/.test(s)) at = after((7 - today.getDay()) % 7);
  else if (/^end of (the |this )?month$/.test(s)) at = make(y, today.getMonth(), new Date(y, today.getMonth() + 1, 0).getDate());
  else if ((m = s.match(/^(this |next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/)) && WEEK.some((w) => w.startsWith(s.replace(/^(this|next) /, "")) || /^(tues|thur|thurs|weds)$/.test(s.replace(/^(this|next) /, "")))) {
    const want = WEEK.findIndex((w) => w.startsWith(m![2]!));
    let n = (want - today.getDay() + 7) % 7 || 7;
    const monday = (today.getDay() + 6) % 7; // days since this week's Monday
    if (m[1] === "next " && monday + n < 7) n += 7; // still in this week: "next friday" is the one after
    at = after(n);
  } else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) at = make(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  else {
    let dd = 0, mm = -1, yy: number | undefined;
    if ((m = s.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${M}(?: (\\d{4}))?$`)))) { dd = Number(m[1]); mm = MONTHS.indexOf(m[2]!); yy = m[3] ? Number(m[3]) : undefined; }
    else if ((m = s.match(new RegExp(`^${M} (\\d{1,2})(?:st|nd|rd|th)?(?: (\\d{4}))?$`)))) { dd = Number(m[2]); mm = MONTHS.indexOf(m[1]!); yy = m[3] ? Number(m[3]) : undefined; }
    else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/))) { dd = Number(m[1]); mm = Number(m[2]) - 1; yy = m[3] ? Number(m[3]) : undefined; }
    if (mm < 0 || mm > 11) return null;
    at = make(yy ?? y, mm, dd);
    if (at !== null && yy === undefined && at < now) at = make(y + 1, mm, dd); // "12 jan" said in December
  }
  return at === null || !Number.isFinite(at) ? null : { at, timed };
}

const clock = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
/** "Fri 8 Jan 2027, 17:00": always the full date, so a misread one is noticed. */
export function sayWhen(at: number, timed: boolean): string {
  const d = new Date(at), up = (s: string) => s[0]!.toUpperCase() + s.slice(1);
  return `${up(WEEK[d.getDay()]!.slice(0, 3))} ${d.getDate()} ${up(MONTHS[d.getMonth()]!)} ${d.getFullYear()}${timed ? ", " + clock(at) : ""}`;
}
export function inWords(at: number, now: number): string {
  if (at < now) { const n = Math.round((midnight(now) - midnight(at)) / DAY); return n < 1 ? "overdue" : `${n} day${n === 1 ? "" : "s"} overdue`; }
  const n = Math.round((midnight(at) - midnight(now)) / DAY);
  if (n === 0) { const hrs = Math.floor((at - now) / HOUR); return hrs < 1 ? "in under an hour" : hrs < 6 ? `in ${hrs} h` : "today"; }
  return n === 1 ? "tomorrow" : `in ${n} days`;
}

// ---------- commands: exact phrasings only; everything else is a question for the model ----------
export function parseDay(raw: string, now = Date.now()): DayCommand | null {
  const text = raw.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (!text || text.length > 300 || /[\r\n]/.test(raw.trim())) return null;
  const t = text.toLowerCase().replace(/^(?:please|hey dom|dom)[, ]+/, "").replace(/[, ]+please$/, "");
  let m: RegExpMatchArray | null;
  if (/^(?:start )?(?:a )?focus(?: session| mode)?$/.test(t)) return { kind: "focus", mins: 25, on: "" };
  // a number is required before "on": "focus on the key points" is a request to the model
  if ((m = t.match(/^(?:start )?(?:a )?focus(?: session)?(?: for)? (\d{1,3}) ?(m|mins?|minutes?|h|hours?)?(?: (?:on|for) (.{1,60}))?$/))) {
    const mins = Number(m[1]) * (m[2]?.[0] === "h" ? 60 : 1);
    return mins >= 1 && mins <= 180 ? { kind: "focus", mins, on: m[3] ? clean(text.replace(/[, ]+please$/i, "").slice(-m[3].length), 60) : "" } : null;
  }
  if (/^(?:stop|end|cancel|finish) (?:the |my )?focus(?: session| mode)?$/.test(t)) return { kind: "unfocus" };
  if (/^(?:today|my day|what'?s (?:on )?(?:today|my day)|brief me|daily brief|where was i)$/.test(t)) return { kind: "today" };
  if (/^(?:deadlines|my deadlines|what'?s due|what is due|show (?:me )?(?:my )?deadlines)$/.test(t)) return { kind: "due" };
  if (/^(?:week|my week|week in review|weekly review|how was my week|what did i do this week)$/.test(t)) return { kind: "week" };
  if (/^(?:(?:export|save) (?:my )?deadlines(?: (?:to|as) (?:a |my )?calendar(?: file)?)?|(?:add|put|send) (?:my )?deadlines (?:in|on|to|into) my calendar|calendar file)$/.test(t)) return { kind: "calendar" };
  if ((m = t.match(/^(?:import|load|read in) (?:(.{1,80}\.ics)|(?:(?:my |the )?deadlines from )?(?:my |the |a )?(?:(.{2,40}?) )?(?:calendar(?: file)?|\.?ics file)|(?:my |the )?deadlines from (?:my |the )?(.{2,40}))$/))) return { kind: "import", name: m[1] ?? m[2] ?? m[3] ?? "" };
  if (/^(?:quiz me|quiz|\/quiz|review(?: my)? (?:flash)?cards|study(?: my)? (?:flash)?cards)$/.test(t)) return { kind: "quiz" };
  if (/^(?:make|create) (?:flash)?cards(?: from (?:that|this|it|the (?:last )?answer|your answer))?$/.test(t)) return { kind: "learn" };
  if ((m = text.match(/^(?:new |add )?(?:flash)?card: ?(.{2,200}?) ?= ?(.{1,300})$/i))) return { kind: "card", q: clean(m[1]!, 200), a: clean(m[2]!, 300) };
  // "<what> due <when>", "add deadline <what> by <when>", "deadline: <what> on <when>"; a question is never an entry
  const asks = /^(?:what|when|why|how|who|which|where|is|are|was|were|do|does|did|can|could|should|will|would|if|tell|explain|list|show)\b/i;
  const add = text.replace(/^(?:please|hey dom|dom)[, ]+/i, "");
  if ((m = add.match(/^(?:add |new )?(?:a )?deadline:? (.{2,120}?),? (?:is )?(?:due |by |on |due on |due by )(.{2,40})$/i)) || (!asks.test(add) && (m = add.match(/^(?:my |the )?(.{2,120}?),? (?:is |are )?due (?:on |by |at |in )?(.{2,40})$/i)))) {
    const w = parseWhen(m[2]!, now) ?? parseWhen("in " + m[2]!, now), what = clean(m[1]!, 120);
    if (w && w.at > now && what) return { kind: "add", what, ...w };
  }
  if ((m = t.match(/^(?:done with|finished|i finished|i'?m done with|mark) (?:my |the )?(.{2,120}?)(?: (?:as )?done)?$/)) && (!t.startsWith("mark ") || / done$/.test(t))) return { kind: "done", what: m[1]! };
  return null;
}

// ---------- the store ----------
export const dayFile = () => join(CHATS_DIR, "..", "day.json");
const empty = (): Store => ({ deadlines: [], cards: [], focus: null, log: [], reviews: {}, timers: [] });
export function loadDay(file = dayFile()): Store {
  let d: Partial<Store>;
  try { d = JSON.parse(readFileSync(file, "utf8")) as Partial<Store>; } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") try { renameSync(file, file + ".broken"); } catch {} // unreadable: kept aside, never overwritten
    return empty();
  }
  const list = <T>(x: unknown, ok: (v: T) => boolean) => (Array.isArray(x) ? (x as T[]).filter((v) => v && typeof v === "object" && ok(v)) : []);
  return {
    deadlines: list<Deadline>(d?.deadlines, (v) => typeof v.what === "string" && Number.isFinite(v.at)),
    cards: list<Card>(d?.cards, (v) => typeof v.q === "string" && typeof v.a === "string" && Number.isFinite(v.due) && Number.isFinite(v.box)),
    focus: d?.focus && Number.isFinite(d.focus.end) ? d.focus : null,
    log: list<Store["log"][0]>(d?.log, (v) => typeof v.day === "string" && Number.isFinite(v.mins)),
    reviews: d?.reviews && typeof d.reviews === "object" ? d.reviews : {},
    timers: list<{ at: number; note: string }>(d?.timers, (v) => Number.isFinite(v.at) && typeof v.note === "string"),
  };
}
export function saveDay(s: Store, file = dayFile()) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  s.log = s.log.slice(-1000);
  writeFileSync(file + ".tmp", JSON.stringify(s), { mode: 0o600 });
  renameSync(file + ".tmp", file); // whole or not at all
}

// ---------- deadlines ----------
/** When to speak up: a day and two hours before a timed one; at 9:00 the day before and on the day for the others. */
const nine = (t: number, n = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 9).getTime(); }; // 9:00 on the clock, also when the clocks change
const nudgeTimes = (d: Deadline) => (d.timed ? [d.at - DAY, d.at - 2 * HOUR] : [nine(d.at, -1), nine(d.at)]);
const passed = (d: Deadline, now: number) => nudgeTimes(d).filter((t) => t <= now).length;
const keyOf = (what: string, at: number) => id(what.toLowerCase() + dayKey(at));
export function addDeadline(s: Store, what: string, at: number, timed: boolean, now: number, src?: string): Deadline | null {
  const base = keyOf(what, at), old = s.deadlines.find((d) => keyOf(d.what, d.at) === base); // by what it says now: a calendar file can have moved it since it got its id
  if (old) { if (!src) { old.at = at; old.timed = timed; delete old.done; old.nudged = passed(old, now); return old; } return null; } // said again: updated; imported again: left alone
  if (s.deadlines.length >= MAX_DEADLINES) return null;
  let key = base;
  for (let i = 2; s.deadlines.some((d) => d.id === key); i++) key = `${base}-${i}`;
  const d: Deadline = { id: key, what, at, timed, nudged: 0, ...(src ? { src } : {}) };
  d.nudged = passed(d, now); // what is already past does not nag at once
  s.deadlines.push(d);
  return d;
}
export const open = (s: Store) => s.deadlines.filter((d) => !d.done).sort((a, b) => a.at - b.at);
/** The one open deadline these words mean, or null when none or several fit. */
export function findDeadline(s: Store, words: string): Deadline | null {
  const w = words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!w.length) return null;
  const hits = open(s).filter((d) => { const have = new Set(d.what.toLowerCase().split(/[^\p{L}\p{N}]+/u)); return w.every((x) => have.has(x)); });
  const same = hits.filter((d) => d.what.toLowerCase() === words.toLowerCase()); // "lab" names "Lab" even next to "Lab report", but not one of two "Lab"s
  return hits.length === 1 ? hits[0]! : same.length === 1 ? same[0]! : null;
}
/** The reminders to give now (each marked as given), at most one per deadline, none for one already past. */
export function takeNudges(s: Store, now: number): string[] {
  const out: string[] = [];
  for (const d of open(s)) {
    const p = passed(d, now);
    if (p > d.nudged) { d.nudged = p; if (d.at > now) out.push(`${d.what}: due ${inWords(d.at, now)} (${sayWhen(d.at, d.timed)})`); }
  }
  return out;
}
export const nextNudge = (s: Store, now: number): number | null => {
  const t = open(s).flatMap(nudgeTimes).filter((x) => x > now);
  return t.length ? Math.min(...t) : null;
};
/** Rows of a /batch deadlines list: "2026-03-01 | exam  (syllabus.pdf)". Past ones are left out. */
export function importDeadlines(s: Store, text: string, now: number): number {
  let n = 0;
  for (const m of text.matchAll(/^[-* ]*(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))? *\| *(.+?)(?: {2}\(([^()]+)\))? *$/gm)) {
    const w = parseWhen(m[1]! + (m[2] ? " " + m[2] : ""), now), what = clean(m[3]!, 120);
    if (w && w.at > now && what && addDeadline(s, what, w.at, w.timed, now, m[4] ?? "folder run")) n++;
  }
  return n;
}

// ---------- flashcards ----------
/** "Q: ..." / "A: ..." pairs; an answer may run over several lines. */
export function parseCards(text: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  let cur: { q: string; a: string } | null = null, inA = false;
  for (const line of text.split(/\r?\n/)) {
    const l = line.replace(/^[\s>*-]+|\*\*/g, "").trim();
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^Q(?:uestion)?\s*\d*\s*[:.]\s*(.+)$/i))) { cur = { q: clean(m[1]!, 300), a: "" }; out.push(cur); inA = false; }
    else if (cur && (m = l.match(/^A(?:nswer)?\s*\d*\s*[:.]\s*(.*)$/i))) { cur.a = clean(m[1]!, 600); inA = true; }
    else if (cur && inA && l && !/^#/.test(l)) cur.a = clean(cur.a + " " + l, 600);
    else if (!l || /^#/.test(l)) inA = false;
  }
  return out.filter((c) => c.q && c.a);
}
export function addCards(s: Store, cards: { q: string; a: string }[], src: string): number {
  const have = new Set(s.cards.map((c) => c.id));
  let n = 0;
  for (const c of cards) {
    const key = id(c.q.toLowerCase());
    if (have.has(key) || s.cards.length >= MAX_CARDS) continue; // the same question again: its progress is kept
    have.add(key);
    s.cards.push({ id: key, q: c.q, a: c.a, box: 0, due: 0, lapses: 0, src });
    n++;
  }
  return n;
}
/** What to review now: cards seen before that are due, then new ones up to the daily allowance (500 imported cards must not all be "due"). */
export function dueCards(s: Store, now: number): Card[] {
  const today = dayKey(now);
  const seen = s.cards.filter((c) => c.first && c.due <= now).sort((a, b) => a.due - b.due);
  const left = Math.max(0, NEW_PER_DAY - s.cards.filter((c) => c.first === today).length);
  return [...seen, ...s.cards.filter((c) => !c.first).slice(0, left)];
}
export type Grade = "again" | "good" | "easy";
export function grade(s: Store, cardId: string, g: Grade, now: number): Card | null {
  const c = s.cards.find((x) => x.id === cardId);
  if (!c) return null;
  c.first ??= dayKey(now);
  if (g === "again") { c.box = 0; c.lapses++; c.due = now + 10 * MIN; }
  else { c.box = Math.min(BOX_DAYS.length - 1, c.box + (g === "easy" ? 2 : 1)); c.due = midnight(now, BOX_DAYS[c.box]!); } // from the morning of that day
  s.reviews[dayKey(now)] = (s.reviews[dayKey(now)] ?? 0) + 1;
  return c;
}

// ---------- focus, and the day in a few lines ----------
export function endFocus(s: Store, now: number): number {
  if (!s.focus) return 0;
  const mins = Math.max(0, Math.round((Math.min(now, s.focus.end) - s.focus.start) / MIN));
  // over midnight, each day gets its own minutes
  for (let from = s.focus.start, left = mins; left > 0; ) {
    const n = Math.min(left, Math.max(1, Math.round((midnight(from, 1) - from) / MIN)));
    s.log.push({ day: dayKey(from), mins: n, on: s.focus.on });
    left -= n;
    from = midnight(from, 1);
  }
  s.focus = null;
  return mins;
}
export const focusMins = (s: Store, day: string) => s.log.filter((l) => l.day === day).reduce((a, l) => a + l.mins, 0);
/** Days in a row, up to today, with a focus session or a review; today counts once something was done. */
export function streak(s: Store, now: number): number {
  const active = (k: string) => Boolean(s.reviews[k]) || focusMins(s, k) > 0;
  let n = 0;
  for (let i = active(dayKey(now)) ? 0 : 1; i < 3650 && active(dayKey(midnight(now, -i))); i++) n++;
  return n;
}
const line = (d: Deadline, now: number) => `- **${d.what}**: ${inWords(d.at, now)}, ${sayWhen(d.at, d.timed)}`;
export function sayDue(s: Store, now: number, max = 12): string {
  const o = open(s);
  if (!o.length) return "Nothing is due. Add one like this: *essay due friday 5pm*.";
  return o.slice(0, max).map((d) => line(d, now)).join("\n") + (o.length > max ? `\n\n…and ${o.length - max} more in the dashboard.` : "");
}
export function brief(s: Store, now: number, extra: { chat?: string; files?: string[] } = {}): string {
  const o = open(s), soon = o.filter((d) => d.at < now + 7 * DAY), cards = dueCards(s, now).length, mins = focusMins(s, dayKey(now)), run = streak(s, now);
  const out = [`### ${sayWhen(now, false)}`];
  out.push(soon.length ? "**Due in the next 7 days**\n" + soon.slice(0, 8).map((d) => line(d, now)).join("\n") : o.length ? `Nothing due this week. Next: ${o[0]!.what}, ${sayWhen(o[0]!.at, o[0]!.timed)}.` : "No deadlines yet. Add one like this: *essay due friday 5pm*.");
  if (s.cards.length) out.push(cards ? `**${cards} card${cards === 1 ? "" : "s"} to review.** Type *quiz me*.` : "Cards: all reviewed for now.");
  out.push((mins ? `Focused ${mins} min today.` : "No focus session yet today. Type *focus 25*.") + (run > 1 ? ` ${run} days in a row.` : ""));
  if (extra.chat || extra.files?.length) out.push("**Where you were**" + (extra.chat ? `\n- Last chat: ${extra.chat}` : "") + (extra.files?.length ? `\n- Files: ${extra.files.join(", ")}` : ""));
  return out.join("\n\n");
}
/** The last 7 days (today included) next to the 7 before, and what comes: a few lines from day.json, no AI. */
export function sayWeek(s: Store, now: number): string {
  const days = (back: number) => Array.from({ length: 7 }, (_, i) => dayKey(midnight(now, -back - i)));
  const mins = (ks: string[]) => ks.reduce((n, k) => n + focusMins(s, k), 0), hm = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${n % 60} min`);
  const these = days(0), m = mins(these), was = mins(days(7)), cards = these.reduce((n, k) => n + (s.reviews[k] ?? 0), 0), from = midnight(now, -6);
  const best = these.map((k, i) => ({ n: focusMins(s, k), at: midnight(now, -i) })).sort((a, b) => b.n - a.n)[0]!;
  const learned = s.cards.filter((c) => c.first && these.includes(c.first)).length;
  const done = s.deadlines.filter((d) => d.done && d.done >= from), late = open(s).filter((d) => d.at < now), next = open(s).filter((d) => d.at >= now && d.at < now + 7 * DAY);
  const names = (l: Deadline[]) => l.slice(0, 5).map((d) => d.what).join(", ") + (l.length > 5 ? ` and ${l.length - 5} more` : "");
  return [`### ${sayWhen(from, false)} to ${sayWhen(now, false)}`,
    m ? `- **Focus:** ${hm(m)}, most on ${WEEK[new Date(best.at).getDay()]![0]!.toUpperCase() + WEEK[new Date(best.at).getDay()]!.slice(1)} (${hm(best.n)}). The week before: ${was ? hm(was) : "none"}.` : `- **Focus:** none${was ? `; the week before: ${hm(was)}` : ""}. *focus 25* starts one.`,
    `- **Cards:** ${cards} review${cards === 1 ? "" : "s"}, ${learned} new.`,
    `- **Finished:** ${done.length ? names(done) : "nothing ticked off"}.`,
    ...(late.length ? [`- **Slipped:** ${names(late)}. *done with …* ticks one off.`] : []),
    `- **Next 7 days:** ${next.length ? next.slice(0, 5).map((d) => `${d.what} (${sayWhen(d.at, d.timed)})`).join(", ") + (next.length > 5 ? ` and ${next.length - 5} more` : "") : "nothing due"}.`].join("\n");
}
/** Open deadlines as a calendar file (RFC 5545). The same deadline keeps the same UID, so importing a newer file updates it instead of doubling it. */
export function toIcs(list: Deadline[], now: number): string {
  const p2 = (n: number) => String(n).padStart(2, "0"), utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, "");
  const date = (t: number, n = 0) => { const d = new Date(midnight(t, n)); return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`; };
  const esc = (x: string) => x.replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const fold = (l: string) => { // at most 75 bytes a line, never in the middle of a character
    const out: string[] = []; let cur = "";
    for (const ch of l) { if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = " "; } cur += ch; }
    return [...out, cur].join("\r\n");
  };
  const alarm = (trigger: string, what: string) => ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + what, "TRIGGER:" + trigger, "END:VALARM"];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dom//Deadlines//EN", "CALSCALE:GREGORIAN",
    ...list.flatMap((d) => { const what = esc("Due: " + d.what); return ["BEGIN:VEVENT", `UID:${d.id}@dom-companion`, "DTSTAMP:" + utc(now), "SUMMARY:" + what,
      ...(d.timed ? ["DTSTART:" + utc(d.at), "DTEND:" + utc(d.at + 15 * MIN), ...alarm("-P1D", what), ...alarm("-PT2H", what)]
        : ["DTSTART;VALUE=DATE:" + date(d.at), "DTEND;VALUE=DATE:" + date(d.at, 1), ...alarm("-PT15H", what), ...alarm("PT9H", what)]), // 9:00 the day before and that morning
      "TRANSP:TRANSPARENT", "END:VEVENT"]; }),
    "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
// ---------- a calendar file in (RFC 5545: Moodle, a university, Google, Outlook) ----------
export type IcsEvent = { uid: string; what: string; at: number; timed: boolean };
const offsetAt = (zone: string, t: number) => { // minutes the zone is ahead of UTC at the instant t
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - Math.floor(t / MIN) * MIN) / MIN);
};
/** The entries that are one thing at one time. `weekly`: repeating ones, left out (a timetable is not a list of deadlines); `guessed`: times in a zone nobody knows, read as this computer's. */
export function parseIcs(text: string): { events: IcsEvent[]; weekly: number; guessed: number } | null {
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) return null;
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/), events: IcsEvent[] = [], fixed = new Map<string, Set<number>>();
  let weekly = 0, guessed = 0, zone = "", cur: Map<string, { v: string; par: string }> | null = null, inside = "", skip = "";
  const when = (f: { v: string; par: string }): { at: number; timed: boolean } | null => {
    const m = f.v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
    if (!m) return null;
    const [y, mo, d, h, mi, s60] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0)) as [number, number, number, number, number, number], sec = Math.min(s60, 59); // a leap second is read as the one before it
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate() || h > 23 || mi > 59 || s60 > 60) return null;
    if (!m[4]) return { at: new Date(y, mo - 1, d, 23, 59).getTime(), timed: false }; // a whole day: its end, like a typed date
    const utc = Date.UTC(y, mo - 1, d, h, mi, sec), id = f.par.match(/;TZID=(?:"([^"]+)"|([^;:]+))/i), tz = id?.[1] ?? id?.[2];
    if (m[7]) return { at: utc, timed: true };
    if (tz) {
      try { const first = utc - offsetAt(tz, utc) * MIN; return { at: utc - offsetAt(tz, first) * MIN, timed: true }; } catch {} // twice: the first try can be on the other side of a clock change
      const only = fixed.get(tz); // a name of its own ("India Standard Time"): the file says how far from UTC it is, which settles it when that never changes
      if (only?.size === 1) return { at: utc - [...only][0]! * MIN, timed: true };
      guessed++;
    }
    return { at: new Date(y, mo - 1, d, h, mi, sec).getTime(), timed: true };
  };
  for (const l of lines) {
    const m = l.match(/^([A-Za-z-]+)((?:;[^:;"=]+=(?:"[^"]*"|[^:;"]*))*):(.*)$/);
    if (!m) continue;
    const key = m[1]!.toUpperCase(), v = m[3]!.trim();
    if (key === "TZID" && !cur) zone = v;
    else if (key === "TZOFFSETTO" && !cur) { const o = v.match(/^([+-])(\d{2})(\d{2})/); if (o) (fixed.get(zone) ?? fixed.set(zone, new Set()).get(zone)!).add((o[1] === "-" ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3]))); }
    else if (key === "BEGIN" && !cur && /^V(EVENT|TODO)$/i.test(v)) { cur = new Map(); inside = v.toUpperCase(); }
    else if (key === "BEGIN" && cur) skip ||= v.toUpperCase(); // an alarm inside an event has its own fields
    else if (key === "END" && skip) { if (v.toUpperCase() === skip) skip = ""; }
    else if (key === "END" && cur && v.toUpperCase() === inside) {
      const at = cur.get(inside === "VTODO" ? "DUE" : "DTSTART"), name = cur.get("SUMMARY")?.v ?? "";
      const what = clean(name.replace(/\\n/gi, " ").replace(/\\([\\;,])/g, "$1").replace(/^due: /i, "").replace(/ (?:is )?due$/i, ""), 120);
      if (cur.has("RRULE") || cur.has("RDATE") || cur.has("RECURRENCE-ID")) weekly++;
      else if (at && what && !/^(cancelled|completed)$/i.test(cur.get("STATUS")?.v ?? "")) {
        const w = when(at);
        if (w) events.push({ uid: clean(cur.get("UID")?.v ?? "", 200), what, ...w });
      }
      cur = null;
    } else if (cur && !skip && !cur.has(key)) cur.set(key, { v, par: m[2]! });
  }
  return { events, weekly, guessed };
}
/** What an import would do: new ones, and ones from an earlier import whose day, time or name changed. Past, known and own exported entries are left alone. */
export function planIcs(s: Store, events: IcsEvent[], now: number): { add: IcsEvent[]; move: { d: Deadline; to: IcsEvent }[] } {
  const add: IcsEvent[] = [], move: { d: Deadline; to: IcsEvent }[] = [], seen = new Set(s.deadlines.map((d) => keyOf(d.what, d.at))), ids = new Set(s.deadlines.map((d) => d.id)), byUid = new Map(s.deadlines.filter((d) => d.uid).map((d) => [d.uid!, d]));
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const old = e.uid ? byUid.get(e.uid) : undefined;
    if (old) { if (!old.done && e.at > now && (old.at !== e.at || old.what !== e.what || old.timed !== e.timed) && !move.some((x) => x.d === old)) move.push({ d: old, to: e }); continue; }
    const key = keyOf(e.what, e.at);
    if (e.at <= now || seen.has(key) || (e.uid.endsWith("@dom-companion") && ids.has(e.uid.slice(0, -14)))) continue;
    seen.add(key);
    add.push(e);
  }
  return { add, move };
}
export function applyIcs(s: Store, p: ReturnType<typeof planIcs>, now: number, src: string): number {
  let n = 0;
  for (const { d, to } of p.move) { d.at = to.at; d.what = to.what; d.timed = to.timed; d.nudged = passed(d, now); n++; }
  for (const e of p.add) { const d = addDeadline(s, e.what, e.at, e.timed, now, src); if (d) { if (e.uid) d.uid = e.uid; n++; } }
  return n;
}

/** File names out of GNOME's recently-used list, newest first. Anything under a Confidential folder is left out before it is looked at. */
export function recentFiles(xbel: string, n = 4): string[] {
  const rows = [...xbel.matchAll(/<bookmark href="file:\/\/([^"]+)"[^>]*?modified="([^"]+)"/g)].map((m) => ({ path: m[1]!, t: m[2]! }))
    .filter((r) => !/(^|\/)confidential(\/|$)/i.test(safeDecode(r.path)));
  const names = rows.sort((a, b) => (a.t < b.t ? 1 : -1)).map((r) => clean(safeDecode(r.path.replace(/&amp;/g, "&")).split("/").pop() ?? "", 60)).filter(Boolean);
  return [...new Set(names)].slice(0, n);
}
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
