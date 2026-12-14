// The dashboard: the numbers (companion-dashboard.js, built from the event log) and the window against a stand-in bridge.
// Run: npm run build && electron scripts/dashboard-smoke.mjs
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
import { aggregate, advice, parseEvents } from "../dist/companion-dashboard.js";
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

const sent = [];
const snapshot = { agg: a, providers: [
  { id: "claude", label: "Claude Code", enabled: true, model: "", hasKey: true, cooling: 0, lastError: "" },
  { id: "openrouter", label: "OpenRouter", enabled: true, model: "", hasKey: true, cooling: 90, lastError: "401" },
  { id: "cohere", label: "Cohere", enabled: false, model: "", hasKey: false, cooling: 0, lastError: "" }],
  advice: advice(a, { openrouter: "OpenRouter" }), openrouter: { usageUsd: 0.5, dailyUsd: 0.1, limitUsd: 5, remainingUsd: 4.5 }, gemini: { api: false }, backend: "multi", hasEvents: true };
ipcMain.handle("dash:get", (_e, days) => (sent.push(["get", days]), snapshot));
ipcMain.handle("dash:providers", (_e, ids, off) => (sent.push(["providers", ids, off]), { ok: true }));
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
  check("no script errors", errs.length === 0, errs.join("|"));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
