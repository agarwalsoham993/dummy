// My day (companion-day.ts): dates, commands, deadlines, cards, focus. Pure, no window. Run: node scripts/day-smoke.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const D = await import("../dist/companion-day.js");
const at = (...a) => new Date(...a).getTime();
const now = at(2026, 11, 23, 10, 0); // Wednesday 23 December 2026, 10:00
const when = (s) => { const w = D.parseWhen(s, now); return w && D.sayWhen(w.at, w.timed); };

// dates
for (const [s, want] of [["friday 5pm", "Fri 25 Dec 2026, 17:00"], ["at 17:30 on friday", "Fri 25 Dec 2026, 17:30"], ["tomorrow", "Thu 24 Dec 2026"], ["wednesday", "Wed 30 Dec 2026"],
  ["next friday", "Fri 1 Jan 2027"], ["next monday", "Mon 28 Dec 2026"], ["12 jan", "Tue 12 Jan 2027"], ["jan 12th 9am", "Tue 12 Jan 2027, 9:00"], ["8/1", "Fri 8 Jan 2027"], ["2027-02-28", "Sun 28 Feb 2027"],
  ["in 3 days", "Sat 26 Dec 2026"], ["in 2 weeks", "Wed 6 Jan 2027"], ["end of the month", "Thu 31 Dec 2026"], ["end of week", "Sun 27 Dec 2026"], ["noon", "Wed 23 Dec 2026, 12:00"], ["9am", "Thu 24 Dec 2026, 9:00"],
  ["31 feb", null], ["13pm", null], ["25:10", null], ["2027-13-01", null], ["the end", null], ["friday or so", null], ["", null], ["monkey", null], ["satisfied", null]]) assert.equal(when(s), want, s);

// commands; ordinary sentences stay with the model
const kind = (s) => D.parseDay(s, now)?.kind ?? null;
for (const [s, k] of [["focus", "focus"], ["focus 50 on Thermo notes", "focus"], ["start a focus session for 1 hour", "focus"], ["stop focus", "unfocus"], ["today", "today"], ["where was I?", "today"], ["what's due?", "due"], ["quiz me", "quiz"],
  ["make cards from that", "learn"], ["card: What is Kp? = the proportional gain", "card"], ["essay due friday 5pm", "add"], ["My lab report is due on 12 jan", "add"], ["add deadline project demo by 8/1", "add"], ["thesis draft due in 3 weeks", "add"],
  ["done with essay", "done"], ["mark lab report done", "done"],
  ["focus on the key points", null], ["focus 500", null], ["what is due diligence", null], ["when is the essay due friday", null], ["the rent due tomorrow is too high, what now", null], ["essay due yesterday", null], ["mark my words", null],
  ["explain the credit card: how = why", null], ["today I learned about PID", null], ["quiz me on chapter 3", null], ["a\nb due friday", null]]) assert.equal(kind(s), k, s);
assert.deepEqual(D.parseDay("focus 50 on Thermo notes", now), { kind: "focus", mins: 50, on: "Thermo notes" });
assert.equal(D.parseDay("My lab report is due on 12 jan", now).what, "lab report");

// deadlines: said again = updated, reminders once each, none for what is past, one clear match to finish it
const s = D.loadDay("/nonexistent/x.json");
D.addDeadline(s, "Essay", at(2026, 11, 25, 17), true, now);
D.addDeadline(s, "Lab report", at(2026, 11, 26, 23, 59), false, now);
D.addDeadline(s, "essay", at(2026, 11, 25, 18), true, now);
assert.equal(s.deadlines.length, 2);
assert.equal(D.nextNudge(s, now), at(2026, 11, 24, 18));
assert.deepEqual(D.takeNudges(s, now), []);
assert.match(D.takeNudges(s, at(2026, 11, 24, 18, 1))[0], /^Essay: due tomorrow/);
assert.deepEqual(D.takeNudges(s, at(2026, 11, 24, 18, 2)), []);
assert.equal(D.takeNudges(s, at(2026, 11, 28)).length, 0); // the laptop was off: nothing about the past
assert.equal(D.findDeadline(s, "report").what, "Lab report");
D.addDeadline(s, "Lab demo", at(2026, 11, 27, 12), true, now);
assert.equal(D.findDeadline(s, "lab"), null); // two fit: do not guess
assert.equal(D.importDeadlines(s, "# All\n2027-03-01 | exam  (syllabus.pdf)\n- 2027-03-02 10:00 | viva\n2020-01-01 | old\n(none found)\n2027-03-01 | exam  (syllabus.pdf)", now), 2);
assert.equal(s.deadlines.find((d) => d.what === "exam").src, "syllabus.pdf");

// cards: progress survives an import of the same card; intervals grow; new ones are rationed
assert.deepEqual(D.parseCards("## Deck\n**Q:** What is PID?\nA: A controller\nwith three terms.\n\nQ2: Empty?\nQ: b\nA: c"), [{ q: "What is PID?", a: "A controller with three terms." }, { q: "b", a: "c" }]);
assert.equal(D.addCards(s, D.parseCards("Q: a\nA: 1\nQ: b\nA: 2"), "x"), 2);
assert.equal(D.addCards(s, [{ q: "A", a: "other" }], "y"), 0);
const c = D.dueCards(s, now)[0];
const next = []; let t = now;
for (let i = 0; i < 4; i++) { D.grade(s, c.id, "good", t); next.push(Math.round((c.due - at(...new Date(t).toLocaleDateString("en-CA").split("-").map((x, j) => (j === 1 ? x - 1 : +x)))) / 864e5)); t = c.due + 36e5; }
assert.deepEqual(next, [1, 3, 7, 16]);
D.grade(s, c.id, "again", t); assert.equal(c.box, 0); assert.equal(c.due, t + 600000); assert.equal(c.lapses, 1);
D.addCards(s, Array.from({ length: 200 }, (_, i) => ({ q: "n" + i, a: "x" })), "bulk");
assert.equal(D.dueCards(s, now + 40 * 864e5).filter((x) => !x.first).length, D.NEW_PER_DAY);
assert.equal(D.grade(s, "nope", "good", now), null);

// focus: only the time really spent counts; the streak runs over days
s.focus = { start: now, end: now + 25 * 6e4, on: "x" };
assert.equal(D.endFocus(s, now + 10 * 6e4), 10); assert.equal(D.endFocus(s, now), 0);
s.focus = { start: now, end: now + 25 * 6e4, on: "" };
assert.equal(D.endFocus(s, now + 9e7), 25); // the laptop slept through the end
const k = { deadlines: [], cards: [], focus: null, reviews: { "2026-12-22": 3, "2026-12-21": 1 }, log: [] };
assert.equal(D.streak(k, now), 2); k.log.push({ day: "2026-12-23", mins: 5, on: "" }); assert.equal(D.streak(k, now), 3);
assert.match(D.brief(s, now, { chat: "PID", files: ["a.pdf"] }), /Essay[\s\S]*to review[\s\S]*Focused 35 min[\s\S]*Last chat: PID/);

// the file: private, whole, and a broken one is kept aside instead of being overwritten
const f = join(mkdtempSync(join(tmpdir(), "day-")), "day.json");
D.saveDay(s, f); assert.deepEqual(D.loadDay(f), JSON.parse(JSON.stringify(s))); if (process.platform !== "win32") assert.equal(statSync(f).mode & 0o777, 0o600);
writeFileSync(f, "{broken"); assert.equal(D.loadDay(f).cards.length, 0); assert.ok(existsSync(f + ".broken")); assert.equal(readFileSync(f + ".broken", "utf8"), "{broken");
writeFileSync(f, '{"cards":[null,{"q":1}],"deadlines":"x","reviews":4}'); assert.deepEqual(D.loadDay(f), { deadlines: [], cards: [], focus: null, log: [], reviews: {}, timers: [] });

// recent files: names only, newest first, nothing from a Confidential folder
const x = (p, m) => `<bookmark href="file://${p}" added="x" modified="${m}" visited="y">`;
assert.deepEqual(D.recentFiles(x("/h/a%20b.pdf", "2026-01-02") + x("/h/Confidential/s.pdf", "2026-01-09") + x("/h/Conf%69dential/t.pdf", "2026-01-09") + x("/h/c.md", "2026-01-03")), ["c.md", "a b.pdf"]);

assert.equal(D.parseDay("focus 50 on Thermo Notes, please", now).on, "Thermo Notes");
{ const z = { focus: { start: at(2026, 11, 23, 23, 40), end: at(2026, 11, 24, 0, 30), on: "" }, log: [] }; assert.equal(D.endFocus(z, at(2026, 11, 24, 1)), 50); assert.deepEqual(z.log.map((l) => [l.day, l.mins]), [["2026-12-23", 20], ["2026-12-24", 30]]); }
{ const z = { deadlines: [] }; for (const [w, d] of [["Lab", 27], ["Lab", 28], ["Lab report", 28]]) D.addDeadline(z, w, at(2026, 11, d), false, now); assert.equal(D.findDeadline(z, "lab"), null); z.deadlines.shift(); assert.equal(D.findDeadline(z, "lab").what, "Lab"); }

// ---------- the engine: a moving clock, and system commands that are only written down ----------
const { dayEngine } = await import("../dist/companion-day-run.js");
const mk = (over = {}) => {
  const o = { clock: now, ran: [], told: [], banners: "true", changes: 0, prompt: "", file: join(mkdtempSync(join(tmpdir(), "eng-")), "day.json") };
  o.hooks = { os: "linux", now: () => o.clock, file: o.file, notify: (a, b) => o.told.push([a, b, o.banners]), changed: () => o.changes++,
    run: async (cmd, args) => { o.ran.push([cmd, ...args].join(" ")); if (cmd === "gsettings" && args[0] === "get") return o.banners + "\n"; if (cmd === "gsettings") o.banners = args.at(-1); return ""; },
    ask: async (p) => (o.prompt = p, { answer: "Q: What does Ki do?\nA: Removes steady error" }), ...over };
  o.e = dayEngine(o.hooks);
  return o;
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const say = async (o, text, last) => o.e.command(D.parseDay(text, o.clock), last);
{
  const o = mk(); o.e.start();
  assert.match((await say(o, "essay due today at 11:00")).say, /Noted: \*\*essay\*\*, due Wed 23 Dec 2026, 11:00/);
  const r = await say(o, "focus 25 on Thermo");
  assert.match(r.say, /Thermo[\s\S]*notifications are quiet[\s\S]*Mind the time: \*\*essay\*\*/);
  assert.equal(o.banners, "false");
  assert.ok(o.ran.findIndex((x) => x.startsWith("systemd-run")) < o.ran.findIndex((x) => x === "gsettings set org.gnome.desktop.notifications show-banners false"), "the way back is arranged first");
  assert.match((await say(o, "focus")).say, /already focusing on Thermo: 25 min/);
  o.clock += 25 * 6e4; await o.e.tick();
  assert.equal(o.e.focus(), null); assert.equal(o.banners, "true");
  assert.deepEqual(o.told, [["Focus done", "25 min on Thermo. Take a short break.", "true"]]); // told after the banners are back, or it would be silent
  await o.e.stop();
}
{ // stopping, Quit and a crash all bring the banners back; your own "do not disturb" is never touched
  const o = mk(); o.e.start(); await say(o, "focus 30"); o.clock += 5 * 6e4;
  assert.match((await say(o, "stop focus")).say, /Stopped after 5 min/); assert.equal(o.banners, "true");
  await say(o, "focus 30"); await o.e.stop(); assert.equal(o.banners, "true"); assert.equal(o.e.focus(), null);
  o.e.start(); await say(o, "focus 30"); // now "crash": a new engine on the same file, after the session's end
  o.clock += 60 * 6e4; const again = dayEngine(o.hooks); again.start(); await settle();
  assert.equal(o.banners, "true"); assert.equal(again.focus(), null); await again.stop(); await o.e.stop();
  const own = mk(); own.banners = "false"; own.e.start(); assert.doesNotMatch((await say(own, "focus 5")).say, /quiet/); await own.e.stop(); assert.equal(own.banners, "false");
  const bare = mk({ run: async () => { throw new Error("no gsettings"); } }); bare.e.start(); assert.match((await say(bare, "focus 5")).say, /Focusing/); await bare.e.stop();
}
{ // "remind me in 20 minutes" where the system has no timer: kept on disk, said once, also after a restart, and while Dom sleeps in the tray
  const o = mk({ os: "darwin" }); await o.e.start(); o.e.remind(600, "stretch"); o.e.remind(1200, "tea");
  o.clock += 601e3; await o.e.tick(); await o.e.tick(); assert.deepEqual(o.told.map((x) => x.slice(0, 2)), [["Reminder", "stretch"]]);
  await o.e.stop(); o.clock += 3600e3; const again = dayEngine(o.hooks); await again.start(); await settle(); // closed when "tea" came due
  assert.equal(o.told.length, 2); assert.match(o.told[1][0], /^Reminder from Wed 23 Dec 2026, 10:20$/); assert.equal(o.told[1][1], "tea"); assert.deepEqual(D.loadDay(o.file).timers, []);
  again.remind(60, "asleep"); await again.stop(); o.clock += 61e3; await again.tick(); assert.equal(o.told[2][1], "asleep");
  const real = mk({ now: () => Date.now() }); real.e.remind(0.3, "real"); await new Promise((r) => setTimeout(r, 900)); assert.equal(real.told.length, 1); // the timer itself, never started = asleep
}
{ // the calendar file: what a calendar app needs, and never over another file
  const dir = mkdtempSync(join(tmpdir(), "ics-")), o = mk({ downloads: () => dir }); await o.e.start();
  assert.match((await say(o, "export my deadlines")).say, /no upcoming deadlines/);
  await say(o, "essay, part 2; draft due 25 dec 5pm"); await say(o, "Prüfung über Regelungstechnik und Zustandsraumdarstellung mit Beobachter due 12 jan");
  const r = await say(o, "export my deadlines to my calendar"), text = readFileSync(r.file, "utf8");
  assert.ok(r.file.endsWith("dom-deadlines.ics") && /^2 deadlines saved/.test(r.say));
  assert.ok((await say(o, "calendar file")).file.endsWith("dom-deadlines (1).ics")); assert.equal(readFileSync(r.file, "utf8"), text);
  assert.ok(text.endsWith("END:VCALENDAR\r\n") && !/[^\r]\n/.test(text)); for (const l of text.split("\r\n")) assert.ok(Buffer.byteLength(l) <= 75, l);
  const whole = text.replace(/\r\n /g, "");
  assert.ok(whole.includes("SUMMARY:Due: essay\\, part 2\\; draft") && whole.includes("DTSTART:" + new Date(at(2026, 11, 25, 17)).toISOString().replace(/[-:]|\.000/g, "")));
  assert.ok(whole.includes("DTSTART;VALUE=DATE:20270112") && whole.includes("DTEND;VALUE=DATE:20270113") && whole.includes("Prüfung über Regelungstechnik und Zustandsraumdarstellung mit Beobachter"));
  const uid = (t) => [...t.matchAll(/UID:(\S+)/g)].map((m) => m[1]); assert.equal(new Set(uid(text)).size, 2); o.clock += 6e4; assert.deepEqual(uid(readFileSync((await say(o, "calendar file")).file, "utf8")), uid(text));
  const inTheWay = join(dir, "a-file"); writeFileSync(inTheWay, "x"); o.hooks.downloads = () => inTheWay; assert.match((await say(o, "calendar file")).say, /could not write/);
  await o.e.stop();
}
{ // the week: the last 7 days next to the 7 before
  const o = mk(); writeFileSync(o.file, JSON.stringify({ log: [{ day: "2026-12-23", mins: 50, on: "" }, { day: "2026-12-21", mins: 90, on: "" }, { day: "2026-12-16", mins: 30, on: "" }, { day: "2026-12-01", mins: 500, on: "" }], reviews: { "2026-12-22": 12, "2026-12-10": 9 },
    deadlines: [{ id: "a", what: "lab", at: at(2026, 11, 20), timed: false, nudged: 2, done: at(2026, 11, 19) }, { id: "b", what: "essay", at: at(2026, 11, 22), timed: false, nudged: 2 }, { id: "c", what: "viva", at: at(2026, 11, 28), timed: false, nudged: 0 }, { id: "d", what: "far", at: at(2027, 2, 1), timed: false, nudged: 0 }], cards: [] }));
  const w = (await dayEngine(o.hooks).command(D.parseDay("how was my week?", now))).say;
  for (const x of ["Thu 17 Dec 2026 to Wed 23 Dec 2026", "2 h 20 min, most on Monday (1 h 30 min). The week before: 30 min", "12 reviews", "**Finished:** lab", "**Slipped:** essay", "viva (Mon 28 Dec 2026)"]) assert.ok(w.includes(x), x + "\n" + w);
  assert.ok(!w.includes("far")); assert.match((await say(mk(), "my week")).say, /Focus:\*\* none[\s\S]*nothing ticked off[\s\S]*nothing due/);
}
{ // stopped while the banners were still being turned off: they are on at the end, whatever the order
  const slow = mk(); const run = slow.hooks.run; slow.hooks.run = async (...a) => { await new Promise((r) => setTimeout(r, 15)); return run(...a); };
  slow.e = dayEngine(slow.hooks); await slow.e.start(); const starting = slow.e.command({ kind: "focus", mins: 10, on: "" }); await new Promise((r) => setTimeout(r, 35)); await slow.e.stop(); await starting; assert.equal(slow.banners, "true");
}
{ // the banners could not be restored: a reminder that came due waits for the system's own timer instead of being shown to nobody
  const o = mk(); await o.e.start(); await say(o, "essay due tomorrow at 10:20"); await say(o, "focus 30"); const run = o.hooks.run; o.hooks.run = async () => { throw new Error("bus gone"); };
  o.clock += 30 * 6e4; await o.e.tick(); assert.deepEqual(o.told.map((x) => x[0]), ["Focus done"]); o.hooks.run = run; o.clock += 41e3; await o.e.tick(); assert.deepEqual(o.told.map((x) => x[0]), ["Focus done", "Due soon"]); await o.e.stop();
}
{ // the timer itself: a session that ends in real time ends by itself
  const real = mk({ now: () => Date.now() }); real.e.start(); await real.e.command({ kind: "focus", mins: 0.005, on: "" }); await new Promise((r) => setTimeout(r, 700)); assert.equal(real.e.focus(), null); assert.equal(real.told.length, 1); await real.e.stop();
}
{ // cards from an answer, the review, a folder run, the dashboard
  const o = mk(); o.e.start();
  assert.match((await say(o, "make cards from that", "short")).say, /Ask me something first/); assert.equal(o.prompt, "");
  assert.match((await say(o, "make cards from that", "The integral term Ki removes the steady state error of the loop.")).say, /1 card saved/); assert.match(o.prompt, /integral term/);
  assert.equal((await say(o, "quiz me")).quiz, true);
  const [card] = o.e.quiz(); assert.equal(o.e.grade(card.id, "nonsense"), null); assert.equal(o.e.grade(card.id, "good").next, "tomorrow"); assert.equal(o.e.quiz().length, 0);
  assert.match((await say(o, "quiz me")).say, /Nothing to review now. Next: Thu 24 Dec 2026/);
  assert.equal(await say(o, "done with dinner"), null); // not a deadline: goes to the model
  const dir = mkdtempSync(join(tmpdir(), "run-")); writeFileSync(join(dir, "w1.flashcards.md"), "Q: x\nA: y\nQ: z\nA: w"); writeFileSync(join(dir, "mine.md"), "Q: not Dom's\nA: file");
  assert.match(o.e.importFolder(dir, "flashcards"), /^2 new cards/); assert.equal(o.e.importFolder(dir, "flashcards"), ""); assert.equal(o.e.importFolder(dir + "/none", "deadlines"), "");
  writeFileSync(join(dir, "ALL-deadlines.md"), "2027-01-05 | quiz 2  (s.pdf)"); assert.match(o.e.importFolder(dir, "deadlines"), /^1 upcoming deadline added/);
  assert.equal(o.e.edit("add", "nonsense").ok, undefined); assert.equal(o.e.edit("add", "viva due 3 feb").ok, true);
  const v = o.e.view(); assert.equal(v.deadlines.length, 2); assert.equal(v.decks.find((x) => x.name === "w1").n, 2); assert.equal(v.days.length, 14); assert.equal(v.days.at(-1).day, "2026-12-23");
  assert.equal(o.e.edit("done", v.deadlines[0].id).ok, true); assert.equal(o.e.view().deadlines.at(-1).done, true); assert.equal(o.e.edit("delete-deck", "w1").ok, true); assert.ok(o.e.edit("delete-deck", "w1").error);
  await o.e.stop();
}
{ // a calendar file in: zones, whole days, folded and escaped text, repeating classes left out, alarms ignored
  const ev = (x) => `BEGIN:VEVENT\r\n${x.join("\r\n")}\r\nEND:VEVENT\r\n`, cal = (...x) => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + x.join("") + "END:VCALENDAR\r\n";
  const zone = (id, ...offs) => `BEGIN:VTIMEZONE\r\nTZID:${id}\r\n` + offs.map((o) => `BEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:${o}\r\nTZOFFSETTO:${o}\r\nEND:STANDARD\r\n`).join("") + "END:VTIMEZONE\r\n";
  const got = D.parseIcs(cal(zone("India Standard Time", "+0530"), zone("Odd Zone", "+0100", "+0200"),
    ev(["UID:1@moodle", "SUMMARY:Lab 1\\, part A\\; Kalman fil", " ter is due", "DTSTART:20270112T182900Z", "BEGIN:VALARM", "SUMMARY:wrong", "DTSTART:20200101T000000Z", "TRIGGER:-P1D", "END:VALARM"]),
    ev(["UID:2", "SUMMARY:Essay", "DTSTART;TZID=Europe/Berlin:20270701T120000"]), ev(["UID:3", "SUMMARY:Winter", "DTSTART;TZID=\"Europe/Berlin\":20270115T120000"]),
    ev(["UID:4", "SUMMARY:Outlook thing", "DTSTART;TZID=India Standard Time:20270115T120000"]), ev(["UID:5", "SUMMARY:Exam", "DTSTART;VALUE=DATE:20270120"]),
    ev(["UID:6", "SUMMARY:Lecture", "DTSTART:20270104T080000Z", "RRULE:FREQ=WEEKLY"]), ev(["UID:7", "SUMMARY:Off", "STATUS:CANCELLED", "DTSTART:20270121T080000Z"]),
    ev(["UID:8", "SUMMARY:Bad", "DTSTART:20270231T080000Z"]), ev(["UID:9", "SUMMARY:Odd", "DTSTART;TZID=Odd Zone:20270122T080000"]), ev(["UID:10", "DTSTART:20270122T080000Z"]),
    "BEGIN:VTODO\r\nUID:11\r\nSUMMARY:Task\r\nDUE:20270123T080000Z\r\nEND:VTODO\r\n"));
  const at = Object.fromEntries(got.events.map((e) => [e.what, new Date(e.at).toISOString().slice(0, 16)]));
  assert.equal(at["Lab 1, part A; Kalman filter"], "2027-01-12T18:29"); assert.equal(at.Essay, "2027-07-01T10:00"); assert.equal(at.Winter, "2027-01-15T11:00"); assert.equal(at["Outlook thing"], "2027-01-15T06:30"); assert.equal(at.Task, "2027-01-23T08:00");
  assert.equal(got.events.find((e) => e.what === "Exam").at, new Date(2027, 0, 20, 23, 59).getTime()); assert.equal(got.events.find((e) => e.what === "Exam").timed, false);
  assert.deepEqual([got.weekly, got.guessed, got.events.length], [1, 1, 7]); assert.equal(D.parseIcs("<html>no</html>"), null);
  // the clocks change: 02:30 does not exist, 01:59 and 03:01 do
  const dst = D.parseIcs(cal(ev(["UID:a", "SUMMARY:A", "DTSTART;TZID=Europe/Berlin:20270328T015900"]), ev(["UID:b", "SUMMARY:B", "DTSTART;TZID=Europe/Berlin:20270328T030100"]))).events; assert.equal(dst[1].at - dst[0].at, 2 * 6e4);
  for (const [t, name] of [["import my calendar", ""], ["import the moodle calendar", "moodle"], ["import deadlines from my calendar", ""], ["Import course.ics", "course.ics"], ["import deadlines from moodle", "moodle"]]) assert.deepEqual(D.parseDay(t, now), { kind: "import", name }, t);
  for (const t of ["import calendar in python", "how do I import my calendar", "import numpy"]) assert.equal(D.parseDay(t, now), null, t);
  // through the engine: a card first, nothing without it, and a newer export updates instead of doubling
  const dir = mkdtempSync(join(tmpdir(), "ics-in-")); let asked = [], yes = false; const o = mk({ downloads: () => dir, approve: async (t) => { asked.push(t); return yes; } }); await o.e.start();
  assert.match((await say(o, "import my calendar")).say, /no calendar file/); const put = (f, ...x) => writeFileSync(join(dir, f), cal(...x));
  put("moodle.ics", ev(["UID:1", "SUMMARY:Lab 1 is due", "DTSTART:20270112T182900Z"]), ev(["UID:2", "SUMMARY:Old", "DTSTART:20200112T182900Z"]), ev(["UID:6", "SUMMARY:Lecture", "DTSTART:20270104T080000Z", "RRULE:FREQ=WEEKLY"]), ev(["UID:3", "SUMMARY:<b>Quiz</b>", "DTSTART;VALUE=DATE:20270120"]));
  assert.equal((await say(o, "import my calendar")).say, "Left as it is."); assert.match(asked[0], /^Add 2 deadlines from moodle.ics:\nLab 1: Tue 12 Jan|^Add 2 deadlines from moodle.ics:\nLab 1: Wed 13 Jan/); assert.match(asked[0], /1 repeating entry left out/); assert.equal(o.e.view().deadlines.length, 0);
  yes = true; assert.match((await say(o, "import my calendar")).say, /^2 deadlines from moodle.ics in My day/); assert.equal(o.e.view().deadlines.length, 2);
  assert.match((await say(o, "import my calendar")).say, /^Nothing new in moodle.ics/); assert.equal(asked.length, 2);
  put("moodle.ics", ev(["UID:1", "SUMMARY:Lab 1 is due", "DTSTART:20270114T182900Z"]), ev(["UID:3", "SUMMARY:<b>Quiz</b>", "DTSTART;VALUE=DATE:20270120"]));
  assert.match((await say(o, "import my calendar")).say, /^1 deadline from moodle.ics updated/); assert.match(asked[2], /^Change 1 from/); assert.equal(o.e.view().deadlines.length, 2); assert.match(o.e.view().deadlines[0].when, /1[45] Jan/);
  // Lab 1 has moved to the 14th: another entry of that name on the day it left is a new one, with an id of its own
  put("moodle.ics", ev(["UID:1", "SUMMARY:Lab 1 is due", "DTSTART:20270114T182900Z"]), ev(["UID:9", "SUMMARY:Lab 1", "DTSTART:20270112T182900Z"]));
  assert.match((await say(o, "import my calendar")).say, /^1 deadline from/); assert.equal(new Set(o.e.view().deadlines.map((d) => d.id)).size, 3);
  // seconds count, and only what was on the card is added: "Gone" was deleted while the card was open
  assert.equal(D.parseIcs(cal(ev(["UID:s", "SUMMARY:S", "DTSTART:20270101T120059Z"]))).events[0].at, Date.UTC(2027, 0, 1, 12, 0, 59)); assert.equal(D.parseIcs(cal(ev(["UID:s", "SUMMARY:S", "DTSTART:20270630T235960Z"]))).events[0].at, Date.UTC(2027, 5, 30, 23, 59, 59));
  { let during = () => {}; const q = mk({ downloads: () => dir, approve: async () => { during(); return true; } }); await q.e.start();
    put("m.ics", ev(["UID:g", "SUMMARY:Gone", "DTSTART:20270115T100000Z"])); await say(q, "import m.ics"); const gone = q.e.view().deadlines[0].id;
    put("m.ics", ev(["UID:g", "SUMMARY:Gone", "DTSTART:20270115T100000Z"]), ev(["UID:n", "SUMMARY:New", "DTSTART:20270116T100000Z"]));
    during = () => q.e.edit("delete", gone); assert.match((await say(q, "import m.ics")).say, /^1 deadline from m.ics in My day/); assert.deepEqual(q.e.view().deadlines.map((d) => d.what), ["New"]);
    put("m.ics", ev(["UID:x", "SUMMARY:Typed", "DTSTART:20270117T100000Z"])); during = () => q.e.edit("add", "Typed due 17 jan 2027"); await say(q, "import m.ics"); assert.equal(q.e.view().deadlines.filter((d) => d.what === "Typed").length, 1);
    await q.e.stop(); }
  const mine = (await say(o, "export my deadlines")).file; assert.match((await say(o, "import dom-deadlines.ics")).say, /^Nothing new/); assert.ok(mine);
  writeFileSync(join(dir, "zz.ics"), "not a calendar"); assert.match((await say(o, "import zz.ics")).say, /not a calendar file/);
  symlinkSync("/etc/passwd", join(dir, "link.ics")); assert.match((await say(o, "import link.ics")).say, /no calendar file/);
  put("big.ics", ...Array.from({ length: 700 }, (_, i) => ev([`UID:b${i}`, `SUMMARY:Item ${i}`, "DTSTART:20270201T080000Z"]))); assert.match((await say(o, "import big.ics")).say, /^497 deadlines .* 203 did not fit/s);
  await o.e.stop();
}
console.log("day ok");
process.exit(0);
