// Watch something and speak up when it changes: a program that is running, a download, a web page. No AI. A timer runs only
// while something is watched. Everything outside (processes, folder, network, clock) is passed in, so tests use stand-ins.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHATS_DIR } from "./companion-log.js";

export type WatchCommand = { kind: "program"; name: string } | { kind: "download" } | { kind: "page"; url: string; word: string } | { kind: "list" } | { kind: "stop"; what: string };
export type Proc = { pid: number; name: string; args: string; secs: number }; // secs: how long it has been running
type Page = { kind: "page"; url: string; word: string; since: number; next: number; lines: string[] | null; had: boolean; fails: number };
type Watch = { kind: "program"; name: string; since: number; pids: number[]; ran: number } | { kind: "download"; since: number; files: string[] } | Page;
export type Hooks = {
  now?: () => number; file?: string;
  procs: () => Promise<Proc[]>;
  downloads: () => Promise<string[]>; // names in the Downloads folder
  page: (url: string) => Promise<string>; // the page's HTML, or throws
  notify: (title: string, body: string, url?: string) => void;
};

const PAGE_EVERY = 15 * 60_000, PAGE_DAYS = 14, MAX = 8, FAST = 8000;
const PARTIAL = /\.(crdownload|part|partial|download)$/i;

export function parseWatch(raw: string): WatchCommand | null {
  const text = raw.trim().replace(/\s+/g, " ");
  if (text.length > 400 || /[\r\n]/.test(raw.trim())) return null;
  let m = text.match(/^(?:please )?(?:watch|keep an eye on|monitor) (https:\/\/[^\s"'<>]+)(?: (?:for|until it says|and tell me when it says) ["“']?(.{2,60}?)["”']?)?$/i);
  if (m) { try { return { kind: "page", url: new URL(m[1]!).href, word: (m[2] ?? "").trim() }; } catch { return null; } }
  const t = text.toLowerCase().replace(/[.!?]+$/, "").replace(/^please /, "");
  if (/^(?:what are you watching|watching what|watches|show (?:my )?watches)$/.test(t)) return { kind: "list" };
  if ((m = t.match(/^stop watching(?: (.{1,100}))?$/))) return { kind: "stop", what: /^(?:everything|all|it|them)$/.test(m[1] ?? "") ? "" : m[1] ?? "" };
  if ((m = text.replace(/[.!?]+$/, "").match(/^(?:please )?(?:tell|ping|notify|alert|let) me (?:know )?when (?:the |my )?(.{1,80}?)(?: (?:is|are|has|have))? ?(?:finish(?:es|ed)?|done|end(?:s|ed)?|completed?s?|exits?|stops?|downloaded)$/i))) {
    const what = m[1]!.trim().replace(/ (?:is|are|has|have)$/i, "");
    if (/^(?:(?:current )?downloads?|file)$/i.test(what)) return { kind: "download" };
    return /^[\w .+@/-]{1,60}$/.test(what) ? { kind: "program", name: what.replace(/ (?:program|process|script|command|job)$/i, "") } : null;
  }
  return null;
}

/** The running programs a name means: its own name, or the script it runs ("train.py", "train"). Never a loose match inside a word. */
export function matching(procs: Proc[], name: string, self = process.pid): Proc[] {
  const n = name.toLowerCase().replace(/\.exe$/, ""), base = (s: string) => s.split(/[\\/]/).pop()!.toLowerCase().replace(/\.exe$/, "");
  const hit = (s: string) => { const b = base(s); return b === n || b.replace(/\.(py|sh|js|ts|rb|pl|jar|r|m)$/, "") === n; };
  // a file open in an editor or a pager is not a program that will "finish"
  const VIEWS = /^(n?vim?|nano|emacs|code|codium|subl|gedit|gnome-text-ed.*|less|more|cat|tail|grep|rg|man|ps)$/;
  return procs.filter((p) => p.pid !== self && (hit(p.name) || !VIEWS.test(base(p.name))) && (hit(p.name) || p.args.split(/\s+/).slice(0, 4).some((a) => !a.startsWith("-") && hit(a))));
}
/** `ps -o pid=,etime=,comm=,args=` as rows. */
export function parsePs(out: string): Proc[] {
  return out.split("\n").flatMap((l) => {
    const m = l.match(/^\s*(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(\S+)\s+(.*)$/);
    return m ? [{ pid: Number(m[1]), secs: Number(m[2] ?? 0) * 86400 + Number(m[3] ?? 0) * 3600 + Number(m[4]) * 60 + Number(m[5]), name: m[6]!, args: m[7]! }] : [];
  });
}

/** What a page says, one entry per line of text: no scripts, styles or tags. Lines that are only numbers, dates or times are left out (counters, clocks). */
export function pageLines(html: string): string[] {
  const text = html.slice(0, 3_000_000).replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h\d|\/td|\/section|\/article)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&");
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 2 && /\p{L}{2}/u.test(l.replace(/\b(am|pm|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/gi, "")));
  return [...new Set(lines.map((l) => l.slice(0, 5000)))].slice(0, 2000);
}

const span = (ms: number) => { const m = Math.round(ms / 60_000); return m < 1 ? `${Math.max(1, Math.round(ms / 1000))} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };
const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };

export function watcher(h: Hooks) {
  const now = h.now ?? Date.now, file = h.file ?? join(CHATS_DIR, "..", "watches.json");
  let list: Watch[] = [], timer: NodeJS.Timeout | null = null, running = false, checking = false;
  // pages are kept over a restart; a program or a download is only watched while Dom runs
  try { const d = JSON.parse(readFileSync(file, "utf8")) as Page[]; if (Array.isArray(d)) list = d.filter((w) => w?.kind === "page" && /^https:\/\//.test(w.url) && Number.isFinite(w.next)).slice(0, MAX); } catch {}
  const save = () => { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(file + ".tmp", JSON.stringify(list.filter((w) => w.kind === "page")), { mode: 0o600 }); renameSync(file + ".tmp", file); };
  function arm() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!running || !list.length) return;
    const fast = list.some((w) => w.kind !== "page"), next = Math.min(...list.map((w) => (w.kind === "page" ? w.next : Infinity)));
    timer = setTimeout(() => void check(), fast ? FAST : Math.max(1000, Math.min(next - now(), PAGE_EVERY)));
    timer.unref?.();
  }
  const drop = (w: Watch) => { list = list.filter((x) => x !== w); };
  const label = (w: Watch) => (w.kind === "program" ? w.name : w.kind === "download" ? `your download${w.files.length > 1 ? "s" : ""}` : w.url.replace(/^https:\/\/|\/$/g, "").slice(0, 80) + (w.word ? ` for “${w.word}”` : ""));

  const same = (w: Watch) => (w.kind === "page" ? `page ${w.url} ${w.word.toLowerCase()}` : label(w)); // label() is for people: two pages of one site look alike there
  async function look(w: Page, first = false): Promise<void> {
    let lines: string[];
    const gone = () => !first && !list.includes(w); // stopped while the page was loading: nothing is said about it
    try { lines = pageLines(await h.page(w.url)); if (gone()) return; w.fails = 0; } catch (e) {
      if (gone()) return;
      w.next = now() + PAGE_EVERY * Math.min(8, ++w.fails); // a site that is down is asked less and less often
      if (w.fails === 8) { h.notify("I stopped watching " + host(w.url), "It could not be read 8 times in a row: " + (e as Error).message.slice(0, 80)); drop(w); }
      return;
    }
    w.next = now() + PAGE_EVERY;
    const has = Boolean(w.word) && lines.some((l) => l.toLowerCase().includes(w.word.toLowerCase())), old = w.lines;
    const fresh = old ? lines.filter((l) => !old.includes(l)) : [];
    w.lines = lines;
    if (!old) { w.had = has; return; } // the first look only learns what is there now
    if (w.word) { if (has && !w.had) { h.notify(`${host(w.url)} now says “${w.word}”`, lines.find((l) => l.toLowerCase().includes(w.word.toLowerCase()))!.slice(0, 160), w.url); drop(w); } w.had = has; }
    else if (fresh.length) h.notify(`${host(w.url)} changed`, fresh.slice(0, 2).join(" · ").slice(0, 200) + (fresh.length > 2 ? ` (+${fresh.length - 2} more)` : ""), w.url);
  }
  async function check(): Promise<void> {
    if (checking) return;
    checking = true;
    try {
      const procs = list.some((w) => w.kind === "program") ? await h.procs().catch(() => null) : null;
      for (const w of [...list]) {
        if (!list.includes(w)) continue; // stopped while another was being checked
        if (w.kind === "program" && procs) {
          const still = matching(procs, w.name).filter((p) => w.pids.includes(p.pid));
          if (!still.length) { drop(w); h.notify(`${w.name} has ended`, `It ran for ${span(w.ran + now() - w.since)}. I can see that it ended, not whether it worked.`); }
        } else if (w.kind === "download") {
          const names = await h.downloads().catch(() => null);
          if (names && !w.files.some((f) => names.includes(f))) { drop(w); const got = w.files.map((f) => f.replace(PARTIAL, "")).filter((f) => names.includes(f)); h.notify("Download finished", got.length ? got.join(", ").slice(0, 160) : "The unfinished file is gone: it is complete, or it was cancelled."); }
        } else if (w.kind === "page" && now() - w.since > PAGE_DAYS * 864e5) { drop(w); save(); h.notify("I stopped watching " + host(w.url), `${PAGE_DAYS} days are over. Ask again to go on.`); } // before another visit, and also when the site is down
        else if (w.kind === "page" && now() >= w.next) { await look(w); save(); }
      }
    } finally { checking = false; arm(); }
  }

  return {
    check,
    start() { running = true; arm(); },
    stop() { running = false; if (timer) clearTimeout(timer); timer = null; list = list.filter((w) => w.kind === "page"); },
    labels: () => list.map(label),
    /** null: nothing here fits, so it is an ordinary sentence for the model. */
    async command(c: WatchCommand): Promise<string | null> {
      if (c.kind === "list") return list.length ? "Watching:\n" + list.map((w) => `- ${label(w)}`).join("\n") + "\n\n*stop watching* ends all of them." : "I am not watching anything. Try *tell me when train.py finishes*, *tell me when my download is done*, or *watch https://… for results*.";
      if (c.kind === "stop") {
        const gone = list.filter((w) => !c.what || label(w).toLowerCase().includes(c.what));
        if (!gone.length) return c.what ? null : "I am not watching anything.";
        list = list.filter((w) => !gone.includes(w));
        save(); arm();
        return `Stopped watching ${gone.map(label).join(", ")}.`;
      }
      let w: Watch;
      if (c.kind === "program") {
        const found = matching(await h.procs().catch(() => []), c.name);
        if (!found.length) return null;
        w = { kind: "program", name: c.name, since: now(), pids: found.map((p) => p.pid), ran: Math.max(...found.map((p) => p.secs)) * 1000 };
      } else if (c.kind === "download") {
        const files = (await h.downloads().catch(() => [])).filter((f) => PARTIAL.test(f));
        if (!files.length) return "I see no unfinished download in your Downloads folder.";
        w = { kind: "download", since: now(), files };
      } else {
        w = { kind: "page", url: c.url, word: c.word, since: now(), next: 0, lines: null, had: false, fails: 0 };
        try { await look(w, true); if (w.fails) throw new Error("no answer"); } catch { return `I could not read ${host(c.url)}. Is the address right, and does it open without signing in?`; }
        if (!w.lines?.length) return `${host(c.url)} has no text I can read (it may be drawn by a script), so I cannot watch it.`;
        if (w.had) return `${host(c.url)} already says “${c.word}”.`;
      }
      list = list.filter((x) => same(x) !== same(w)); // asked again: replaced
      if (list.length >= MAX) return `I am already watching ${MAX} things. *stop watching* one first.`;
      list.push(w);
      save(); arm();
      return w.kind === "program" ? `Watching **${w.name}**${w.pids.length > 1 ? ` (${w.pids.length} running)` : ""}, running for ${span(w.ran)}. I'll tell you when it ends.`
        : w.kind === "download" ? `Watching ${w.files.length === 1 ? `**${w.files[0]!.replace(PARTIAL, "")}**` : w.files.length + " downloads"}. I'll tell you when ${w.files.length === 1 ? "it is" : "they are"} done.`
        : `Watching ${host(w.url)}${w.word ? ` for “${w.word}”` : ""}: a look every 15 minutes, for ${PAGE_DAYS} days at most. The site sees an ordinary visit without your sign-in.`;
    },
  };
}
