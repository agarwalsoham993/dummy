// The dashboard window: reads one snapshot from the main process on open and on Refresh. No timers, no polling.
const $ = (id) => document.getElementById(id);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (k === "class") el.className = v; else if (k in el) el[k] = v; else el.setAttribute(k, v); }
  el.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
const num = (n) => Number(n || 0).toLocaleString();
const tok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n || 0));
const secs = (ms) => (ms ? (ms / 1000).toFixed(1) + " s" : "-");
const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? "just now" : m < 90 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
const table = (heads, rows) => {
  const t = h("table"), hr = t.insertRow();
  heads.forEach((x, i) => hr.append(h("th", { class: i && x.num ? "num" : "", textContent: x.label ?? x })));
  for (const r of rows) { const tr = t.insertRow(); r.forEach((c, i) => { const td = tr.insertCell(); if (heads[i].num) td.className = "num"; td.append(c instanceof Node ? c : document.createTextNode(String(c))); }); }
  return t;
};
const bar = (frac, cls = "") => h("div", { class: "bar-track" }, h("div", { class: "bar-fill " + cls, style: `width:${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%` }));
const empty = (msg) => h("p", { class: "muted", textContent: msg });

const BILLING = {
  openrouter: "https://openrouter.ai/settings/credits", cohere: "https://dashboard.cohere.com/billing", gemini: "https://aistudio.google.com/usage",
  claude: "https://claude.ai/settings/usage", codex: "https://chatgpt.com/codex/settings/usage", agy: "https://aistudio.google.com/usage",
};
const ERR_HINT = { auth: "Key rejected or expired: save a new one in Settings.", quota: "Out of requests for now: another provider took over.", credits: "Out of credit: top it up.", "network/timeout": "No answer in time: connection or a slow provider.", server: "The provider had a problem on its side.", unavailable: "No provider could take the request.", other: "Other." };

let view = null;
function render(d) {
  view = d;
  const a = d.agg, t = a.totals;
  $("state").textContent = d.hasEvents ? "" : "No requests recorded yet. Choose “Several providers at once” in Settings; every answer after that shows up here.";
  $("advice").hidden = !d.advice.length;
  $("advice-list").replaceChildren(...d.advice.map((x) => h("li", { textContent: x })));
  $("kpis").replaceChildren(...[
    ["Requests", num(t.n), t.err ? num(t.err) + " failed" : "none failed"],
    ["Success", t.n ? Math.round((t.ok / t.n) * 100) + "%" : "-", t.backup ? num(t.backup) + " saved by a backup" : "no backups needed"],
    ["Tokens", tok(t.tin + t.tout), tok(t.tin) + " in · " + tok(t.tout) + " out"],
    ["Typical time", secs(t.p50), "slowest 1 in 20: " + secs(t.p95)],
  ].map(([k, v, s]) => h("div", { class: "kpi" }, h("span", { textContent: k }), h("b", { textContent: v }), h("span", { textContent: s }))));
  chart(a.daily);
  providers(d);
  credits(d);
  $("models").replaceChildren(a.models.length ? table(["Model", { label: "Requests", num: 1 }, { label: "Tokens", num: 1 }, { label: "Avg", num: 1 }],
    a.models.map((m) => [m.model + " (" + (d.providers.find((p) => p.id === m.id)?.label ?? m.id) + ")", num(m.n), tok(m.tokens), secs(m.avgMs)])) : empty("No answers in this period."));
  const tasks = Object.entries(a.tasks), tmax = Math.max(1, ...tasks.map((x) => x[1]));
  $("tasks").replaceChildren(tasks.length ? table(["Kind", { label: "Answers", num: 1 }, ""], tasks.map(([k, n]) => [{ chat: "Questions", plan: "Screen control", voice: "Voice", compact: "Summaries" }[k] ?? k, num(n), bar(n / tmax)])) : empty("Nothing yet."));
  errors(a.errors);
}

function chart(days) {
  const W = 900, H = 150, pad = 18, max = Math.max(1, ...days.map((x) => x.n)), bw = (W - pad) / days.length;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H + 18}`); svg.setAttribute("class", "bars"); svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Requests per day: " + days.map((x) => `${x.day} ${x.n}`).join(", "));
  const rect = (cls, x, y, w, hh, title) => { const r = document.createElementNS(svg.namespaceURI, "rect"); r.setAttribute("class", cls); r.setAttribute("x", x); r.setAttribute("y", y); r.setAttribute("width", w); r.setAttribute("height", Math.max(0, hh)); const tt = document.createElementNS(svg.namespaceURI, "title"); tt.textContent = title; r.append(tt); svg.append(r); };
  const label = (x, y, text, anchor) => { const e = document.createElementNS(svg.namespaceURI, "text"); e.setAttribute("x", x); e.setAttribute("y", y); e.setAttribute("text-anchor", anchor || "middle"); e.textContent = text; svg.append(e); };
  days.forEach((x, i) => {
    const bh = (x.n / max) * H, eh = (x.err / max) * H, bx = pad + i * bw + bw * 0.12, w = bw * 0.76;
    rect("n", bx, H - bh, w, bh, `${x.day}: ${x.n} requests, ${x.err} failed, ${tok(x.tokens)} tokens`);
    if (x.err) rect("e", bx, H - eh, w, eh, `${x.day}: ${x.err} failed`);
    if (days.length <= 10 || i % Math.ceil(days.length / 10) === 0) label(bx + w / 2, H + 13, x.day.slice(5));
  });
  label(0, 10, String(max), "start");
  $("chart").replaceChildren(days.some((x) => x.n) ? svg : empty("No requests in this period."));
}

function providers(d) {
  const ps = d.providers;
  if (!ps.length) return $("providers").replaceChildren(empty("No providers are set up. Open Settings and choose “Several providers at once”."));
  const total = Math.max(1, ...ps.map((p) => d.agg.providers[p.id]?.n ?? 0));
  const move = (i, step) => { const ids = ps.map((p) => p.id); [ids[i], ids[i + step]] = [ids[i + step], ids[i]]; save(ids, ps.filter((p) => !p.enabled).map((p) => p.id)); };
  const rows = ps.map((p, i) => {
    const s = d.agg.providers[p.id] ?? { n: 0, err: 0, tin: 0, tout: 0, avgMs: 0, backup: 0 };
    const state = !p.enabled ? h("span", { class: "chip", textContent: "off" }) : !p.hasKey && p.id !== "agy" && p.id !== "codex" ? h("span", { class: "chip bad", textContent: "no key" })
      : p.cooling ? h("span", { class: "chip warn", textContent: "paused " + p.cooling + " s", title: p.lastError }) : h("span", { class: "chip ok", textContent: "ready" });
    const up = h("button", { type: "button", textContent: "↑", disabled: i === 0, title: "Try earlier" }), down = h("button", { type: "button", textContent: "↓", disabled: i === ps.length - 1, title: "Try later" });
    up.addEventListener("click", () => move(i, -1)); down.addEventListener("click", () => move(i, 1));
    const sw = h("button", { type: "button", textContent: p.enabled ? "Turn off" : "Turn on" });
    sw.addEventListener("click", () => save(ps.map((x) => x.id), ps.filter((x) => (x.id === p.id ? p.enabled : !x.enabled)).map((x) => x.id)));
    return [h("b", { textContent: p.label }), state, num(s.n), s.err ? h("span", { class: "chip bad", textContent: s.err }) : "0", tok(s.tin + s.tout), secs(s.avgMs), num(s.backup), bar(s.n / total), h("span", { class: "tools" }, up, down, " ", sw)];
  });
  $("providers").replaceChildren(table(["Provider", "State", { label: "Requests", num: 1 }, { label: "Failed", num: 1 }, { label: "Tokens", num: 1 }, { label: "Avg", num: 1 }, { label: "As backup", num: 1 }, "Share", "Manage"], rows),
    h("p", { class: "muted", textContent: "Top is tried first. A provider that fails or runs out of quota is paused for a while and the next one answers." }));
}
async function save(ids, off) {
  const r = await window.dash.providers(ids, off);
  if (r?.error) $("state").textContent = r.error;
  load();
}

function credits(d) {
  const rows = d.providers.map((p) => {
    const s = d.agg.providers[p.id], used = s ? tok(s.tin + s.tout) + " tokens this period" : "no use this period";
    let what;
    if (p.id === "openrouter") what = d.openrouter ? `$${(d.openrouter.usageUsd ?? 0).toFixed(4)} spent in total, $${(d.openrouter.dailyUsd ?? 0).toFixed(4)} today` + (d.openrouter.limitUsd != null ? `; $${(d.openrouter.remainingUsd ?? 0).toFixed(2)} left of $${d.openrouter.limitUsd}` : "; no spending limit on the key") : p.hasKey ? "balance unavailable (offline or key rejected)" : "no key saved";
    else if (p.id === "gemini") what = d.gemini?.api ? `${d.gemini.used} of ${d.gemini.limit || "?"} requests used today (${d.gemini.primary})` : "free-tier request counts, kept by Google";
    else if (p.id === "cohere") what = "trial or production key: Cohere does not report a balance";
    else what = "subscription or sign-in: not billed per token, so no balance to show";
    return [h("b", { textContent: p.label }), what, used, h("a", { href: BILLING[p.id], target: "_blank", rel: "noreferrer", textContent: "Open billing ↗" })];
  });
  $("credits").replaceChildren(rows.length ? table(["Provider", "Credits and spend", "Use", ""], rows) : empty("No providers set up."));
}

function errors(e) {
  const entries = Object.entries(e.byClass), total = entries.reduce((s, x) => s + x[1], 0) || 1;
  const left = entries.length ? table(["Kind", { label: "Count", num: 1 }, "", "What it means"], entries.sort((x, y) => y[1] - x[1]).map(([k, n]) => [k, num(n), bar(n / total, "err"), ERR_HINT[k] ?? ""])) : h("p", { class: "muted", textContent: "No errors in this period." });
  const recent = e.recent.length ? table(["When", "Provider", "Kind", "Message"], e.recent.map((x) => [ago(x.t), d0(x.id), x.cls, x.msg])) : null;
  $("errors").replaceChildren(left, ...(recent ? [h("h2", { textContent: "Latest" }), recent] : []));
}
const d0 = (id) => view?.providers.find((p) => p.id === id)?.label ?? id;

async function load() {
  const d = await window.dash.get(Number($("range").value)).catch(() => null);
  if (!d) return ($("state").textContent = "Could not read the usage.");
  render(d);
}
$("range").addEventListener("change", load);
$("refresh").addEventListener("click", load);
$("settings").addEventListener("click", () => window.dash.action("settings"));
$("export").addEventListener("click", async () => { const r = await window.dash.action("export"); if (r?.message) $("state").textContent = r.message; });
$("reset").addEventListener("click", async () => { if (confirm("Delete the request history this dashboard is built from? Your chats and keys are not touched.")) { await window.dash.action("reset"); load(); } });
load();
