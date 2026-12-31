// The running side of My day (companion-day.ts holds the rules): the focus timer, the deadline reminders, and quiet
// notifications during a focus session. One timer at most, set for the next thing that happens; nothing polls.
// Everything outside (clock, notifications, system commands) is passed in, so the tests run it with stand-ins.
import { lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as D from "./companion-day.js";
import { secretPath } from "./companion-files.js";
import type { OS } from "./platform.js";

export type Hooks = {
  os: OS; now?: () => number; file?: string;
  run: (cmd: string, args: string[]) => Promise<string>;
  notify: (title: string, body: string) => void;
  changed: () => void; // focus started or ended: the mascot and the menu follow
  ask: (prompt: string) => Promise<{ answer?: string; error?: string }>; // one-off question to the brain, nothing saved
  extra?: () => { chat?: string; files?: string[] };
  downloads?: () => string; // where the calendar file goes, and where one to import is looked for
  approve?: (text: string) => Promise<boolean>; // the card: nothing is imported without it
};
export type Reply = { say: string; quiz?: boolean; file?: string };

const BANNERS = ["org.gnome.desktop.notifications", "show-banners"];
const UNIT = "dom-focus-end";
const LEARN = "Make flashcards from the text below: 3 to 10, only facts worth remembering, each exactly 'Q: question' on one line then 'A: short answer' on the next. " +
  "No other text. Use only what the text says.\n\n";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function dayEngine(h: Hooks) {
  const now = h.now ?? Date.now, file = h.file ?? D.dayFile();
  let s = D.loadDay(file), timer: NodeJS.Timeout | null = null, running = false;
  let life = 0; // one number per start
  let hushing: Promise<void> = Promise.resolve(), holdUntil = 0;
  let quiet = false; // this session turned the banners off (they were on), so this session turns them back on
  const save = () => { D.saveDay(s, file); arm(); };

  /** One timer for whatever comes next: the end of the focus session or the next reminder. */
  function arm() {
    if (timer) clearTimeout(timer);
    timer = null;
    const own = Math.min(Infinity, ...s.timers.map((x) => x.at)); // a reminder you set yourself comes while Dom sleeps in the tray too
    const next = Math.min(own, ...(running ? [s.focus?.end ?? Infinity, holdUntil > now() ? holdUntil : Infinity, D.nextNudge(s, now()) ?? Infinity] : []));
    if (next === Infinity) return;
    timer = setTimeout(() => void tick(), Math.max(250, Math.min(next - now(), 6 * 3600_000))); // at most 6 h: a sleeping laptop or a changed clock is noticed
    timer.unref?.();
  }
  async function tick() {
    const t = now(), rung = s.timers.filter((x) => x.at <= t);
    if (rung.length) {
      s.timers = s.timers.filter((x) => x.at > t);
      D.saveDay(s, file); // before it is shown: never twice
      for (const x of rung) h.notify(t - x.at > 120_000 ? `Reminder from ${D.sayWhen(x.at, true)}` : "Reminder", x.note); // late: the computer was off or asleep, or Dom was closed
    }
    if (!running) return arm();
    if (s.focus && now() >= s.focus.end) await finish(); // the banners are back before anything else is said
    if (!s.focus && now() >= holdUntil) for (const text of D.takeNudges(s, now())) h.notify("Due soon", text); // held back during a session (a deadline inside it was named at the start)
    save();
  }

  async function hush(secs: number) {
    if (h.os !== "linux") return;
    try {
      if ((await h.run("gsettings", ["get", ...BANNERS])).trim() !== "true") return; // already quiet by your own choice: not ours to change
      // the way back is arranged BEFORE anything is changed: even if Dom is killed, the system itself turns them on again
      await h.run("systemd-run", ["--user", "--quiet", "--collect", `--unit=${UNIT}`, `--on-active=${secs + 30}s`, "gsettings", "set", ...BANNERS, "true"]);
      await h.run("gsettings", ["set", ...BANNERS, "false"]);
      quiet = true;
    } catch {} // no GNOME or no systemd: the session simply runs without it
  }
  async function unhush() {
    await hushing; // stopped while the banners were still being turned off: wait, then turn them on again
    if (!quiet) return;
    quiet = false;
    try {
      await h.run("gsettings", ["set", ...BANNERS, "true"]);
      await h.run("systemctl", ["--user", "stop", UNIT + ".timer"]);
    } catch { holdUntil = now() + 40_000; } // the system's timer does it within 30 s: reminders wait for that, or nobody would see them
  }
  async function finish() {
    const on = s.focus?.on, mins = D.endFocus(s, now());
    save();
    h.changed();
    await unhush(); // first, or our own message would be silenced
    const cards = D.dueCards(s, now()).length;
    h.notify("Focus done", `${mins} min${on ? " on " + on : ""}. Take a short break.` + (cards ? ` ${plural(cards, "card")} to review: type "quiz me".` : ""));
  }

  async function command(c: D.DayCommand, lastAnswer = ""): Promise<Reply | null> {
    const t = now();
    switch (c.kind) {
      case "focus": {
        if (s.focus) return { say: `You are already focusing${s.focus.on ? " on " + s.focus.on : ""}: ${Math.max(1, Math.round((s.focus.end - t) / 60_000))} min left. Type *stop focus* to end it.` };
        const end = t + c.mins * 60_000, within = D.open(s).filter((d) => d.at > t && d.at <= end + 2 * 3600_000);
        s.focus = { start: t, end, on: c.on };
        save();
        h.changed();
        await (hushing = hush(c.mins * 60));
        if (quiet && s.focus) { s.focus.quiet = true; D.saveDay(s, file); } // remembered: after a crash the next start knows to bring them back
        return { say: `Focusing for ${c.mins} min${c.on ? " on **" + c.on + "**" : ""}. I'll sit still${quiet ? ", and notifications are quiet until the end" : ""}. *stop focus* ends it.` +
          (within.length ? `\n\nMind the time: ${within.map((d) => `**${d.what}** is due ${D.sayWhen(d.at, d.timed)}`).join("; ")}.` : "") };
      }
      case "unfocus": {
        if (!s.focus) return { say: "No focus session is running." };
        const mins = D.endFocus(s, t);
        save();
        h.changed();
        await unhush();
        return { say: mins ? `Stopped after ${mins} min. ${D.focusMins(s, D.dayKey(t))} min today.` : "Stopped." };
      }
      case "today": return { say: D.brief(s, t, h.extra?.() ?? {}) };
      case "due": return { say: D.sayDue(s, t) };
      case "week": return { say: D.sayWeek(s, t) };
      case "calendar": {
        const list = D.open(s).filter((d) => d.at > t), dir = h.downloads?.();
        if (!list.length) return { say: "There are no upcoming deadlines to export. Add one like this: *essay due friday 5pm*." };
        if (!dir) return null;
        const no = { say: "I could not write into your Downloads folder." };
        try { mkdirSync(dir, { recursive: true }); } catch { return no; }
        for (let i = 0; i < 100; i++) try {
          const path = join(dir, `dom-deadlines${i ? ` (${i})` : ""}.ics`);
          writeFileSync(path, D.toIcs(list, t), { flag: "wx" }); // a new file, never over another one
          return { file: path, say: `${plural(list.length, "deadline")} saved as a calendar file in your Downloads folder. Click it below to add ${list.length === 1 ? "it" : "them"} to your calendar, or send it to your phone and open it there.\n\nExport again after changes: most calendars then update the same entries instead of doubling them.` };
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return no; }
        return { say: "There are already a hundred of these files in Downloads. Delete the old ones first." };
      }
      case "import": {
        const dir = h.downloads?.() ?? "", want = c.name.replace(/\.ics$/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        let files: { name: string; path: string; t: number }[] = [];
        try {
          if (dir && !secretPath(dir)) files = readdirSync(dir).filter((n) => /\.ics$/i.test(n) && want.every((w) => n.toLowerCase().includes(w)) && (want.length || !/^dom-deadlines/.test(n)))
            .map((name) => ({ name, path: join(dir, name), st: lstatSync(join(dir, name)) })).filter((f) => f.st.isFile() && f.st.size < 5_000_000).map(({ name, path, st }) => ({ name, path, t: st.mtimeMs })).sort((a, b) => b.t - a.t);
        } catch {}
        const f = files[0];
        if (!f) return { say: `I see no ${want.length ? `calendar file with “${c.name}” in its name` : "calendar file (.ics)"} in your Downloads folder. In Moodle: Calendar > Export calendar. Save the file there, then ask again.` };
        let got: ReturnType<typeof D.parseIcs> = null;
        try { got = D.parseIcs(readFileSync(f.path, "utf8")); } catch {}
        const file = f.name.replace(/[*_`[\]<>\u0000-\u001f]/g, " ").slice(0, 80);
        if (!got) return { say: `${file} is not a calendar file I can read.` };
        const plan = D.planIcs(s, got.events, t), n = plan.add.length, m = plan.move.length;
        const left = [got.weekly ? `${plural(got.weekly, "repeating entry").replace("entrys", "entries")} left out: My day keeps deadlines, not a timetable.` : "", got.guessed ? `${plural(got.guessed, "time")} in a time zone I don't know, read as this computer's own.` : ""].filter(Boolean).join(" ");
        if (!n && !m) return { say: `Nothing new in ${file}: everything in it is past or already in My day.${left ? " " + left : ""}` };
        const show = [...plan.add.map((e) => `${e.what}: ${D.sayWhen(e.at, e.timed)}`), ...plan.move.map((x) => `${x.d.what}: now ${x.to.what === x.d.what ? "" : x.to.what + ", "}${D.sayWhen(x.to.at, x.to.timed)}`)];
        const ask = `${n ? `Add ${plural(n, "deadline")}` : ""}${n && m ? " and " : ""}${m ? `${n ? "c" : "C"}hange ${m}` : ""} from ${file}:\n${show.slice(0, 6).join("\n")}${show.length > 6 ? `\n…and ${show.length - 6} more` : ""}${left ? "\n\n" + left : ""}`;
        if (!h.approve || !(await h.approve(ask))) return { say: "Left as it is." };
        // planned again, because the list may have changed while the card was open; and nothing that was not on the card
        const now2 = now(), p2 = D.planIcs(s, got.events, now2);
        p2.add = p2.add.filter((e) => plan.add.includes(e)); p2.move = p2.move.filter((x) => plan.move.some((y) => y.d.id === x.d.id && y.to === x.to));
        const ok = D.applyIcs(s, p2, now2, "calendar: " + file), fit = p2.add.length + p2.move.length;
        if (!fit) return { say: "Nothing left to do: what was on the card is past or in My day by now." };
        save();
        return { say: `${plural(ok, "deadline")} from ${file} ${n ? "in My day" : "updated"}. I'll remind you before each. Type *what's due* to see them; importing a newer export later updates them instead of doubling them.` + (ok < fit ? ` ${fit - ok} did not fit: the list holds ${D.MAX_DEADLINES}.` : "") + (fit < n + m ? ` ${n + m - fit} left out: past or already in My day by now.` : "") };
      }
      case "add": {
        const d = D.addDeadline(s, c.what, c.at, c.timed, t);
        if (!d) return { say: "That is more deadlines than I can keep. Finish or delete some in the dashboard (My day)." };
        save();
        return { say: `Noted: **${d.what}**, due ${D.sayWhen(d.at, d.timed)} (${D.inWords(d.at, t)}). I'll remind you the day before and ${d.timed ? "2 hours before" : "that morning"}.` };
      }
      case "done": {
        const d = D.findDeadline(s, c.what);
        if (!d) return null; // not one of your deadlines: an ordinary sentence for the model
        d.done = t;
        save();
        return { say: `Done: **${d.what}**. ${D.open(s).length ? `Next: ${D.open(s)[0]!.what}, ${D.inWords(D.open(s)[0]!.at, t)}.` : "Nothing else is due."}` };
      }
      case "card": {
        const n = D.addCards(s, [{ q: c.q, a: c.a }], "typed");
        save();
        return { say: n ? `Card saved: **${c.q}** → ${c.a}` : "You already have a card with that question." };
      }
      case "learn": {
        if (lastAnswer.trim().length < 40) return { say: "Ask me something first; then *make cards from that* turns the answer into flashcards." };
        const r = await h.ask(LEARN + lastAnswer.slice(0, 12_000));
        if (r.error) return { say: "I could not make cards: " + r.error };
        const cards = D.parseCards(r.answer ?? "").slice(0, 12), n = D.addCards(s, cards, "chat");
        save();
        return { say: n ? `${plural(n, "card")} saved. Type *quiz me* any time.\n\n` + cards.map((x) => `- **${x.q}** ${x.a}`).join("\n") : cards.length ? "You already have those cards." : "I found nothing in that answer worth a card." };
      }
      case "quiz": {
        const n = D.dueCards(s, t).length;
        if (n) return { say: `${plural(Math.min(n, D.SESSION), "card")}. Say the answer to yourself, then check.`, quiz: true };
        const next = s.cards.filter((x) => x.first).sort((a, b) => a.due - b.due)[0];
        return { say: s.cards.length ? `Nothing to review now.${next ? ` Next: ${D.sayWhen(next.due, false)}.` : ""}` : "No cards yet. Three ways to get some: *make cards from that* after an answer, *card: question = answer*, or `/batch` → Flashcards on a folder." };
      }
    }
  }

  return {
    command,
    async start() { // also after a crash or a restart: a session whose time is up is closed, one still running goes on
      if (running) return;
      running = true;
      const mine = ++life;
      quiet = Boolean(s.focus?.quiet);
      if (s.focus && now() >= s.focus.end) { D.endFocus(s, now()); D.saveDay(s, file); await unhush(); }
      if (running && mine === life) await tick(); // not when Sleep or Quit came meanwhile
    },
    /** Sleep or Quit: the session ends here and the banners come back (the system's own timer stays as a second way back). */
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
      if (s.focus) { D.endFocus(s, now()); D.saveDay(s, file); h.changed(); }
      arm(); // only for reminders you set yourself
      return unhush();
    },
    tick,
    /** "remind me in 20 minutes to …" where the system has no timer of its own: on disk, so quitting, updating or a restart does not lose it. */
    remind(secs: number, note: string) { s.timers = [...s.timers, { at: now() + secs * 1000, note }].slice(-100); save(); },
    focus: () => s.focus,
    strip() { // the few words shown when the panel opens empty
      const d = D.open(s)[0], t = now();
      return { due: d && d.at < t + 7 * 864e5 ? `${d.what.slice(0, 30)}: ${D.inWords(d.at, t)}` : "", cards: D.dueCards(s, t).length, focus: Boolean(s.focus) };
    },
    quiz: () => D.dueCards(s, now()).slice(0, D.SESSION).map(({ id, q, a, src }) => ({ id, q, a, src: src ?? "" })),
    grade(id: unknown, g: unknown) {
      if (typeof id !== "string" || (g !== "again" && g !== "good" && g !== "easy")) return null;
      const c = D.grade(s, id, g, now());
      if (!c) return null;
      save();
      return { next: g === "again" ? "again in a moment" : D.inWords(c.due, now()) };
    },
    /** After a /batch run: its flashcards and deadlines become cards and reminders. `dir` is that run's own results folder. */
    importFolder(dir: string, task: string): string {
      let n = 0;
      try {
        for (const f of readdirSync(dir).filter((x) => (task === "flashcards" ? /\.flashcards(-\d+)?\.md$/ : /^ALL-deadlines(-\d+)?\.md$/).test(x)).slice(0, 1000)) {
          const p = join(dir, f);
          if (statSync(p).size > 2_000_000) continue;
          const text = readFileSync(p, "utf8");
          n += task === "flashcards" ? D.addCards(s, D.parseCards(text), f.replace(/\.flashcards(-\d+)?\.md$/, "")) : D.importDeadlines(s, text, now());
        }
      } catch { return ""; }
      if (!n) return "";
      save();
      return task === "flashcards" ? `${plural(n, "new card")} in your deck: type "quiz me".` : `${plural(n, "upcoming deadline")} added: I'll remind you. Type "what's due".`;
    },
    /** What the dashboard's My day tab shows. */
    view() {
      const t = now(), decks = new Map<string, { n: number; learned: number }>();
      for (const c of s.cards) { const k = c.src || "typed", d = decks.get(k) ?? { n: 0, learned: 0 }; d.n++; if (c.box >= 4) d.learned++; decks.set(k, d); }
      const days = Array.from({ length: 14 }, (_, i) => { const x = new Date(t); const k = D.dayKey(new Date(x.getFullYear(), x.getMonth(), x.getDate() - 13 + i).getTime()); return { day: k, n: D.focusMins(s, k), reviews: s.reviews[k] ?? 0 }; });
      const row = (d: D.Deadline) => ({ id: d.id, what: d.what, when: D.sayWhen(d.at, d.timed), words: d.done ? "done" : D.inWords(d.at, t), late: !d.done && d.at < t, done: Boolean(d.done), src: d.src ?? "" });
      return { deadlines: [...D.open(s), ...s.deadlines.filter((d) => d.done).sort((a, b) => b.done! - a.done!).slice(0, 20)].map(row), due: D.dueCards(s, t).length, cards: s.cards.length,
        decks: [...decks].map(([name, d]) => ({ name, ...d })).sort((a, b) => b.n - a.n), days, streak: D.streak(s, t), focus: s.focus };
    },
    edit(op: unknown, arg: unknown): { ok?: true; error?: string; say?: string } {
      if (typeof arg !== "string") return { error: "Bad request." };
      const d = s.deadlines.find((x) => x.id === arg);
      if (op === "add") {
        const c = D.parseDay(arg, now());
        if (c?.kind !== "add") return { error: "I could not read a date in that. Write it like: essay due friday 5pm" };
        const x = D.addDeadline(s, c.what, c.at, c.timed, now());
        if (!x) return { error: "The list is full." };
        save();
        return { ok: true, say: `${x.what}: ${D.sayWhen(x.at, x.timed)}` };
      }
      if (op === "done" && d) { if (d.done) delete d.done; else d.done = now(); }
      else if (op === "delete" && d) s.deadlines = s.deadlines.filter((x) => x !== d);
      else if (op === "delete-deck" && s.cards.some((c) => (c.src || "typed") === arg)) s.cards = s.cards.filter((c) => (c.src || "typed") !== arg);
      else return { error: "That is gone already." };
      save();
      return { ok: true };
    },
  };
}
