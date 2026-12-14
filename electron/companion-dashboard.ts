import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
// The dashboard's numbers: the event log (one line per provider attempt, counts only) turned into totals, a daily series,
// per-provider and per-model rows and an error breakdown. Pure: the caller reads the file, so it is easy to test.
export type Ev = { t: number; id: string; model?: string; ok: 0 | 1; ms?: number; i?: number; o?: number; task?: string; fb?: number; cls?: string; status?: number; msg?: string };

export function parseEvents(text: string): Ev[] {
  const out: Ev[] = [];
  for (const line of text.split("\n")) {
    try {
      const e = JSON.parse(line) as Ev;
      if (typeof e.t === "number" && typeof e.id === "string") out.push(e);
    } catch {} // a half-written last line
  }
  return out;
}

const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]! : 0);
const dayKey = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** days: 1 = today, 7, 30; 0 = everything kept. */
export function aggregate(all: Ev[], days: number, now = Date.now()) {
  const from = days > 0 ? new Date(new Date(now).setHours(0, 0, 0, 0) - (days - 1) * 864e5).getTime() : 0;
  const evs = all.filter((e) => e.t * 1000 >= from);
  const oks = evs.filter((e) => e.ok), lat = oks.map((e) => e.ms ?? 0);
  const tokens = (e: Ev) => (e.i ?? 0) + (e.o ?? 0);
  const totals = {
    n: evs.length, ok: oks.length, err: evs.length - oks.length, tin: oks.reduce((a, e) => a + (e.i ?? 0), 0), tout: oks.reduce((a, e) => a + (e.o ?? 0), 0),
    avgMs: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0, p50: pct(lat, 0.5), p95: pct(lat, 0.95), backup: oks.filter((e) => e.fb).length,
  };
  const span = days > 0 ? days : Math.min(30, Math.max(1, Math.ceil((now - (evs[0]?.t ?? now / 1000) * 1000) / 864e5) + 1));
  const daily: { day: string; n: number; err: number; tokens: number }[] = [];
  for (let k = span - 1; k >= 0; k--) daily.push({ day: dayKey(now - k * 864e5), n: 0, err: 0, tokens: 0 });
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const prov: Record<string, { n: number; err: number; tin: number; tout: number; lat: number[]; backup: number }> = {};
  const models: Record<string, { id: string; model: string; n: number; tokens: number; lat: number[] }> = {};
  const byClass: Record<string, number> = {}, tasks: Record<string, number> = {};
  for (const e of evs) {
    const d = byDay.get(dayKey(e.t * 1000));
    if (d) { d.n++; d.err += e.ok ? 0 : 1; d.tokens += tokens(e); }
    const p = (prov[e.id] ??= { n: 0, err: 0, tin: 0, tout: 0, lat: [], backup: 0 });
    p.n++;
    if (e.ok) { p.tin += e.i ?? 0; p.tout += e.o ?? 0; p.lat.push(e.ms ?? 0); p.backup += e.fb ? 1 : 0; tasks[e.task ?? "chat"] = (tasks[e.task ?? "chat"] ?? 0) + 1; }
    else { p.err++; byClass[e.cls ?? "other"] = (byClass[e.cls ?? "other"] ?? 0) + 1; }
    if (e.ok && e.model) {
      const m = (models[e.id + "/" + e.model] ??= { id: e.id, model: e.model, n: 0, tokens: 0, lat: [] });
      m.n++; m.tokens += tokens(e); m.lat.push(e.ms ?? 0);
    }
  }
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  return {
    days, totals, daily,
    providers: Object.fromEntries(Object.entries(prov).map(([id, p]) => [id, { n: p.n, err: p.err, tin: p.tin, tout: p.tout, avgMs: avg(p.lat), p95: pct(p.lat, 0.95), backup: p.backup }])),
    models: Object.values(models).map((m) => ({ id: m.id, model: m.model, n: m.n, tokens: m.tokens, avgMs: avg(m.lat) })).sort((a, b) => b.n - a.n).slice(0, 12),
    errors: { byClass, recent: evs.filter((e) => !e.ok).slice(-12).reverse().map((e) => ({ t: e.t, id: e.id, cls: e.cls ?? "other", msg: e.msg ?? "" })) },
    tasks,
  };
}

/** Plain-language hints from the numbers; the dashboard shows them above the tables. */
export function advice(a: ReturnType<typeof aggregate>, labels: Record<string, string>): string[] {
  const out: string[] = [];
  const lab = (id: string) => labels[id] ?? id;
  for (const e of a.errors.recent) if (e.cls === "auth" && !out.some((o) => o.startsWith(lab(e.id) + " rejected"))) out.push(`${lab(e.id)} rejected its key: save a new one in Settings.`);
  for (const [id, p] of Object.entries(a.providers)) {
    if (p.n >= 5 && p.err / p.n > 0.5) out.push(`${lab(id)} failed ${p.err} of ${p.n} tries in this period. Move it down the list or turn it off.`);
    if (p.avgMs > 20000) out.push(`${lab(id)} averages ${(p.avgMs / 1000).toFixed(0)} s per answer. A faster provider placed first would help.`);
  }
  if (a.errors.byClass.quota) out.push(`${a.errors.byClass.quota} ${a.errors.byClass.quota === 1 ? "request was" : "requests were"} refused for quota. Another provider took over where one was available.`);
  if (a.errors.byClass.credits) out.push("A provider ran out of credit. Top it up or move it down the list.");
  return out.slice(0, 6);
}

// ---------- past chats and storage ----------
export const safeChatId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,64}$/.test(id);

type Turn = { q?: unknown; a?: unknown; t?: unknown };
/** One chat file as a list row. Text is what the file holds (private details are still placeholders), capped for the search box. */
export function chatRow(id: string, chat: { turns?: Turn[]; starred?: unknown }, updatedMs: number) {
  const turns = (Array.isArray(chat.turns) ? chat.turns : []).filter((t) => typeof t.q === "string");
  if (!turns.length) return null;
  const q0 = String(turns[0]!.q).trim().split("\n")[0]!.slice(0, 70);
  return { id, title: q0, turns: turns.length, updated: Math.round(updatedMs), starred: Boolean(chat.starred),
    when: turns.map((t) => (typeof t.t === "number" ? t.t : 0)).filter(Boolean),
    text: turns.map((t) => `${t.q}\n${typeof t.a === "string" ? t.a : ""}`).join("\n").slice(0, 20000) };
}

export function chatMarkdown(chat: { turns?: Turn[] }, name: string): string {
  const out = ["# Chat with " + name, ""];
  for (const t of Array.isArray(chat.turns) ? chat.turns : []) {
    if (typeof t.q !== "string") continue;
    out.push(`**You**${typeof t.t === "number" ? " · " + new Date(t.t * 1000).toLocaleString() : ""}`, "", t.q, "", `**${name}**`, "", typeof t.a === "string" ? t.a : "", "");
  }
  return out.join("\n");
}

/** Bytes under a folder (or of a file); 0 when it is missing. Never follows links. */
export async function walkSize(path: string): Promise<number> {
  try {
    const st = await stat(path);
    if (!st.isDirectory()) return st.size;
    let n = 0;
    for (const e of await readdir(path, { withFileTypes: true })) n += e.isSymbolicLink() ? 0 : await walkSize(join(path, e.name));
    return n;
  } catch { return 0; }
}

/** Money spent through a provider that can charge, against its caps: the same rule as providers.py cap_reason (free models never count). */
export function spendState(usage: { day?: string | undefined; spend?: Record<string, { day_for?: string; day?: number; month_for?: string; month?: number }> | undefined }, p: { id: string; model: string; capDay?: number; capMonth?: number }, now = Date.now()) {
  if (p.id !== "openrouter") return null;
  // the ledger counts Pacific days (like Google's quota), and a stale file must not make yesterday's spend today's
  const sp = usage.spend?.[p.id] ?? {}, day = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }), month = day.slice(0, 7);
  const today = sp.day_for === day ? sp.day ?? 0 : 0, monthly = sp.month_for === month ? sp.month ?? 0 : 0;
  const free = (p.model || "openrouter/free").endsWith(":free") || (p.model || "openrouter/free") === "openrouter/free";
  const capDay = p.capDay ?? 0.5, capMonth = p.capMonth ?? 5;
  return { today, month: monthly, capDay, capMonth, free, paused: !free && (today >= capDay || monthly >= capMonth) };
}
