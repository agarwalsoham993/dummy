// The dashboard: the numbers (companion-dashboard.js, built from the event log) and the window against a stand-in bridge.
// Run: npm run build && electron scripts/dashboard-smoke.mjs
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
import { aggregate, advice, parseEvents, chatRow, chatMarkdown, safeChatId, walkSize, spendState } from "../dist/companion-dashboard.js";
import { UNNAMED } from "./a11y.mjs";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };

const now = new Date(2026, 11, 14, 15, 0, 0).getTime(), t = (daysAgo, h = 10) => Math.floor(new Date(2026, 11, 14 - daysAgo, h).getTime() / 1000);
const log = [
  { t: t(0), id: "claude", model: "sonnet", ok: 1, ms: 2000, i: 100, o: 50, task: "chat", fb: 0 },
  { t: t(0, 11), id: "gemini", ok: 0, ms: 300, cls: "quota", status: 429, msg: "quota" },
  { t: t(0, 11), id: "claude", model: "sonnet", ok: 1, ms: 4000, i: 10, o: 5, task: "plan", fb: 1 },
  { t: t(2), id: "openrouter", ok: 0, cls: "auth", msg: "401" },
  { t: t(40), id: "claude", model: "old", ok: 1, ms: 1, i: 1, o: 1 },
].sort((x, y) => x.t - y.t).map((e) => JSON.stringify(e)).join("\n") + "\n{half";
const evs = parseEvents(log);
check("a half-written last line is ignored", evs.length === 5);
const a = aggregate(evs, 7, now);
check("7 days: totals count only the period", a.totals.n === 4 && a.totals.ok === 2 && a.totals.err === 2 && a.totals.tin === 110 && a.totals.backup === 1 && a.totals.avgMs === 3000, JSON.stringify(a.totals));
check("daily series has one entry per day, today last", a.daily.length === 7 && a.daily.at(-1).n === 3 && a.daily.at(-1).err === 1 && a.daily[4].err === 1, JSON.stringify(a.daily));
check("per provider and per model rows", a.providers.claude.n === 2 && a.providers.gemini.err === 1 && a.models.length === 1 && a.models[0].n === 2);
check("errors are grouped by kind, newest first", a.errors.byClass.quota === 1 && a.errors.byClass.auth === 1 && a.errors.recent[0].id === "gemini");
check("today only / all kept", aggregate(evs, 1, now).totals.n === 3 && aggregate(evs, 0, now).totals.n === 5);
check("advice names a rejected key and the quota", advice(a, { openrouter: "OpenRouter" }).join("|").includes("OpenRouter rejected its key") && advice(a, {}).join("|").includes("quota"));

const row = chatRow("c1", { turns: [{ q: "How do springs work?\nplease", a: "Hooke", t: 100 }, { q: "and dampers", a: "", t: 200 }], starred: 1 }, 5000);
check("a chat becomes a row: title is the first line of the first question, text is searchable", row.title === "How do springs work?" && row.turns === 2 && row.starred && row.text.includes("Hooke") && chatRow("x", { turns: [] }, 1) === null);
check("a chat exports to Markdown and ids are checked", chatMarkdown({ turns: [{ q: "hi", a: "yo", t: 1 }] }, "Dom").includes("**Dom**\n\nyo") && safeChatId("2026-ab_1") && !safeChatId("../x") && !safeChatId(5));
const usage = { day: "2026-12-15", spend: { openrouter: { day_for: "2026-12-15", day: 0.6, month_for: "2026-12", month: 1 } } };
check("spend: a paid model is paused at the daily cap, a free one never; a new day starts again", spendState(usage, { id: "openrouter", model: "x/y" }, Date.UTC(2026, 11, 15, 20)).paused && !spendState(usage, { id: "openrouter", model: "x:free" }).paused && !spendState(usage, { id: "openrouter", model: "" }).paused && !spendState(usage, { id: "openrouter", model: "x/y" }, Date.UTC(2026, 11, 16, 20)).paused && spendState(usage, { id: "openrouter", model: "x/y" }, Date.UTC(2026, 11, 15, 20)).paused && spendState(usage, { id: "cohere", model: "" }) === null && !spendState(usage, { id: "openrouter", model: "x/y", capDay: 1 }).paused);
check("folder sizes add up and a missing folder is 0", (await walkSize(here)) > 1000 && (await walkSize(here + "/nope")) === 0);
const sent = [];
const snapshot = { agg: a, providers: [
  { id: "claude", label: "Claude Code", enabled: true, model: "", hasKey: true, cooling: 0, lastError: "" },
  { id: "openrouter", label: "OpenRouter", enabled: true, model: "", hasKey: true, cooling: 90, lastError: "401" },
  { id: "cohere", label: "Cohere", enabled: false, model: "", hasKey: false, cooling: 0, lastError: "" }],
  advice: advice(a, { openrouter: "OpenRouter" }), openrouter: { usageUsd: 0.5, dailyUsd: 0.1, limitUsd: 5, remainingUsd: 4.5 }, gemini: { api: false }, backend: "multi", hasEvents: true };
ipcMain.handle("dash:get", (_e, days) => (sent.push(["get", days]), snapshot));
ipcMain.handle("dash:providers", (_e, ids, off) => (sent.push(["providers", ids, off]), { ok: true }));
const chatsData = [{ ...row, updated: Date.now(), when: [Math.floor(Date.now() / 1000)] }, { id: "c2", title: "Other topic", turns: 1, updated: Date.now() - 1e8, starred: false, when: [], text: "Other topic\nanswer about gears" }];
ipcMain.handle("dash:chats", () => chatsData);
ipcMain.handle("dash:chat", (_e, op, id) => (sent.push(["chat", op, id]), { ok: true }));
const dayData = { deadlines: [{ id: "d1", what: "essay", when: "Fri 25 Dec 2026, 17:00", words: "tomorrow", late: false, done: false, src: "" }, { id: "d2", what: "lab <b>x</b>", when: "Mon", words: "done", late: false, done: true, src: "s.pdf" }], due: 3, cards: 9,
  decks: [{ name: "w1", n: 9, learned: 3 }], days: Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${10 + i}`, n: i, reviews: 0 })), streak: 4, focus: null };
ipcMain.handle("dash:day", () => dayData);
ipcMain.handle("dash:day-edit", (_e, op, arg) => (sent.push(["day", op, arg]), op === "add" && arg === "x" ? { error: "I could not read a date" } : { ok: true, say: "ok" }));
ipcMain.handle("dash:storage", () => [{ label: "Chats", path: "/x", what: "Your saved conversations.", clear: "chats", bytes: 2048 }, { label: "Logs", path: "/y", what: "Logs.", clear: "cache", bytes: 5e6 }]);
ipcMain.handle("dash:action", (_e, n) => (sent.push(["action", n]), { ok: true }));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "dashboard-preload.cjs"), sandbox: true } });
  const errs = [];
  w.webContents.on("console-message", (_e, level, msg) => level >= 3 && errs.push(msg));
  await w.loadFile(join(here, "..", "mascot", "dashboard.html"));
  const js = (c) => w.webContents.executeJavaScript(c), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(400);
  const text = await js(`document.body.innerText`);
  check("it loads once, with the 7 day range, and shows the figures", sent.filter((s) => s[0] === "get").length === 1 && sent[0][1] === 7 && text.includes("Requests") && text.includes("50%") && text.includes("$0.5000 spent in total") && text.includes("$4.50 left of $5"), JSON.stringify(sent) + text.slice(0, 300));
  check("the chart, provider rows, model row and error rows are drawn", (await js(`document.querySelectorAll('svg.bars rect.n').length`)) === 7 && (await js(`document.querySelectorAll('#providers tbody tr, #providers table tr').length`)) === 4 && text.includes("quota") && text.includes("Key rejected"));
  check("state chips: ready, paused, off", text.includes("ready") && text.includes("paused 90 s") && text.includes("off"));
  await js(`[...document.querySelectorAll('#providers button')].find((b) => b.textContent === '↓').click()`);
  await wait(200);
  check("moving a provider down sends the new order and reloads", JSON.stringify(sent.find((s) => s[0] === "providers")) === JSON.stringify(["providers", ["openrouter", "claude", "cohere"], ["cohere"]]) && sent.filter((s) => s[0] === "get").length === 2, JSON.stringify(sent));
  await js(`document.getElementById('range').value = '30'; document.getElementById('range').dispatchEvent(new Event('change'))`);
  await wait(200);
  check("changing the period asks again", sent.at(-1)[0] === "get" && sent.at(-1)[1] === 30);
  await js(`document.getElementById('t-day').click()`);
  await wait(300);
  const dt = await js(`document.getElementById('p-day').innerText`);
  check("My day: deadlines, cards to review, streak and decks are shown; names are text, never HTML", dt.includes("essay") && dt.includes("lab <b>x</b>") && dt.includes("9 in all") && dt.includes("days in a row") && dt.includes("w1") && (await js(`document.querySelectorAll('#day-list b').length`)) === 0, dt);
  await js(`document.getElementById('day-new').value = 'x'; document.getElementById('day-add').requestSubmit()`); await wait(150);
  check("a deadline without a readable date is refused and the text is kept", (await js(`document.getElementById('toast').textContent`)).includes("could not read") && (await js(`document.getElementById('day-new').value`)) === "x");
  await js(`document.querySelector('#day-list button[aria-label="Done: essay"]').click()`); await wait(150);
  check("Done goes to the main process by id", JSON.stringify(sent.filter((x) => x[0] === "day").at(-1)) === '["day","done","d1"]');
  check("My day: every control has a name", (await js(UNNAMED)).length === 0);
  await js(`document.getElementById('t-chats').click()`);
  await wait(300);
  check("the Chats tab lists chats with totals and a 14 day chart", (await js(`document.querySelectorAll('#chat-list tr').length`)) === 3 && (await js(`document.getElementById('chat-kpis').innerText`)).includes("3") && (await js(`document.querySelectorAll('#chat-chart rect.n').length`)) >= 1 && (await js(`!document.getElementById('p-chats').hidden && document.getElementById('p-usage').hidden`)));
  await js(`const q = document.getElementById('chat-q'); q.value = 'gears'; q.dispatchEvent(new Event('input'))`);
  check("searching filters by words inside the answers", (await js(`document.querySelectorAll('#chat-list tr').length`)) === 2 && (await js(`document.getElementById('chat-list').innerText`)).includes("Other topic"));
  await js(`window.confirm = () => true; [...document.querySelectorAll('#chat-list button')].find((b) => b.textContent === 'Delete').click()`);
  await wait(200);
  check("deleting a chat asks the main process by id", JSON.stringify(sent.find((x) => x[0] === "chat")) === JSON.stringify(["chat", "delete", "c2"]), JSON.stringify(sent));
  await js(`document.getElementById('t-chats').focus(); document.getElementById('tabs').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
  await wait(300);
  const st = await js(`document.getElementById('storage').innerText`);
  check("arrow keys move between tabs; Storage shows sizes and what each is", (await js(`document.getElementById('t-storage').getAttribute('aria-selected')`)) === "true" && st.includes("2 KB") && st.includes("5.0 MB") && (await js(`document.getElementById('p-storage').innerText`)).includes("details.json"), st);
  const bad = await js(`(() => { const d = document.createElement('div'); d.id = 'probe'; d.innerHTML = '<button id="b1"><span aria-hidden="true">×</span></button><select id="s1"><option>Normal</option></select><button id="b2" aria-label="Fine">x</button><button id="b3"><img alt="Close" width="1" height="1"></button><input type="button" id="i1"><input type="button" id="i2" value="Go"><label>Size <select id="s2"><option>A</option></select></label>'; document.body.append(d); return true; })()`) && await js(UNNAMED);
  await js(`document.getElementById('probe').remove()`);
  check("the name check catches an icon-only button and an unlabelled select, and accepts real names", JSON.stringify(bad.map((x) => x.split("#")[1])) === JSON.stringify(["b1", "s1", "i1"]), JSON.stringify(bad));
  check("every visible control on the dashboard has a name, and ids are unique", (await js(UNNAMED)).length === 0 && (await js(`new Set([...document.querySelectorAll('[id]')].map(e => e.id)).size === document.querySelectorAll('[id]').length`)), JSON.stringify(await js(UNNAMED)));
  check("no script errors", errs.length === 0, errs.join("|"));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
