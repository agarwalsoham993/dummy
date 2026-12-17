// The permission selector and usage dial in the chat panel, against a stand-in bridge. Run: electron scripts/panel-smoke.mjs
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
import { UNNAMED } from "./a11y.mjs";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
const sent = [];
ipcMain.on("companion:permission", (_e, m) => sent.push(m));
ipcMain.handle("companion:usage", () => ({ primary: "gemini-flash-lite-latest", used: 90, limit: 100, learned: true, resetAt: Date.now() + 3 * 3600e3, blockedUntil: 0, api: true, models: [{ name: "gemini-flash-lite-latest", n: 90, tokens: 1234 }] }));
const pasted = [], opened = [];
ipcMain.on("companion:open-dashboard", (_e, t) => opened.push(t));
ipcMain.handle("companion:paste-shot", (_e, b) => (pasted.push(b.length), { ok: true }));
const fbSeen = [];
ipcMain.handle("companion:feedback", (_e, p) => (fbSeen.push(p), p.text ? { id: "x", saved: true, analysis: { summary: "asked too often" } } : { error: "Write a few words first." }));
for (const c of ["companion:history", "companion:chats", "companion:stroll", "companion:ask"]) ipcMain.handle(c, () => ({ turns: [], chats: [] }));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "index.html"));
  const js = (c) => w.webContents.executeJavaScript(c);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await js(`document.getElementById('form').hidden = false`); // the chat opens: the dial reads usage
  await wait(500);
  check("the dial shows used/limit and warns near the limit", (await js(`document.getElementById('usage-text').textContent`)) === "90/100" && (await js(`document.getElementById('usage').classList.contains('warn')`)));
  await js(`document.getElementById('usage').click()`);
  const pop = await js(`document.getElementById('usage-pop').textContent`);
  check("the details name the model, the limit's source and the reset", pop.includes("gemini-flash-lite-latest: 90 of 100") && pop.includes("reported by Google") && pop.includes("midnight Pacific"), pop);
  await js(`const s = document.getElementById('perm'); s.value = 'auto'; s.dispatchEvent(new Event('change'))`);
  await wait(200);
  check("choosing a permission mode tells the main process", sent.join() === "auto", sent.join());
  check("screenshot and control sit in the header next to the name; the mic is inside the composer; thumbs are with the answer actions",
    await js(`(() => { const q = (id) => document.getElementById(id); return q('shot').closest('#head') && q('control').closest('#head') && q('mic').closest('.composer') && q('fb-up').closest('#actions') && q('fb-down').closest('#actions') && !q('fb'); })()`));
  await js(`document.getElementById('fb-up').click()`);
  await new Promise((r) => setTimeout(r, 150));
  check("a thumbs-up is sent as quick feedback (no write-up)", fbSeen.at(-1)?.quick === true && fbSeen.at(-1)?.category === "answer");
  await js(`document.getElementById('fb-down').click()`);
  check("the feedback form opens", (await js(`!document.getElementById('fb-box').hidden`)) && (await js(`document.getElementById('fb-down').getAttribute('aria-expanded')`)) === "true");
  await js(`document.getElementById('fb-send').click()`);
  await wait(200);
  check("an empty feedback is refused with a message", (await js(`document.getElementById('fb-state').textContent`)).includes("few words"), await js(`document.getElementById('fb-state').textContent`));
  await js(`document.getElementById('fb-cat').value = 'permission'; document.getElementById('fb-text').value = 'it asked three times'; document.getElementById('fb-send').click()`);
  await wait(300);
  check("feedback goes out with its category and text, and the write-up is shown", fbSeen.at(-1)?.category === "permission" && fbSeen.at(-1)?.text === "it asked three times" && (await js(`document.getElementById('fb-state').textContent`)).includes("asked too often"), JSON.stringify(fbSeen));
  // the work log: events from the main process become lines in the chat, then stay under the answer
  await js(`workStart()`);
  w.webContents.send("act-progress", { id: "look0", text: "Looking at your screen", state: "run" });
  w.webContents.send("act-progress", { id: "look0", text: "Looked at your screen (0.4 s)", state: "ok" });
  w.webContents.send("act-progress", { id: "s0-0", text: "Click “Search”", state: "run" });
  w.webContents.send("act-progress", { id: "s0-0", text: "Click “Search”: nothing was clicked first", state: "fail" });
  await wait(200);
  const lines = await js(`[...document.querySelectorAll('#bubble .work li')].map(li => li.className + '|' + li.textContent)`);
  check("work log: one line per step, updated in place, failures marked", JSON.stringify(lines) === JSON.stringify(["ok|✓ Looked at your screen (0.4 s)", "fail|✕ Click “Search”: nothing was clicked first"]), JSON.stringify(lines));
  await js(`workEnd(false)`);
  check("work log: opens by itself when something failed, and says how many", (await js(`document.querySelector('#bubble .work').open`)) && (await js(`document.querySelector('#bubble .work summary').textContent`)).includes("1 failed of 2"));
  // paste: long text becomes a chip and is expanded on send; short text pastes normally; an image becomes the screenshot
  const pasteInfo = await js(`(() => {
    const send = (fill) => { const dt = new DataTransfer(); fill(dt); const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); input.dispatchEvent(ev); return ev.defaultPrevented; };
    input.value = 'summarise: ';
    input.setSelectionRange(input.value.length, input.value.length);
    const short = send((dt) => dt.setData('text/plain', 'tiny'));
    const long = send((dt) => dt.setData('text/plain', 'x'.repeat(800)));
    return { short, long, box: input.value, expanded: expandPastes(input.value).length };
  })()`);
  check("pasting long text adds a chip instead of the text; short text is left alone",
    !pasteInfo.short && pasteInfo.long && pasteInfo.box === "summarise: [Pasted text #1 · 800 chars]" && pasteInfo.expanded > 800, JSON.stringify(pasteInfo));
  await js(`document.getElementById('shot-chip').hidden = true; (async () => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([137,80,78,71])], 'a.png', { type: 'image/png' })); input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  await wait(300);
  check("pasting an image sends it to the main process and shows the screenshot chip", pasted.length === 1 && pasted[0] === 4 && (await js(`!document.getElementById('shot-chip').hidden`)), JSON.stringify(pasted));
  await js(`input.value = '/chats'; form.requestSubmit()`);
  await wait(200);
  check("typing /chats opens the dashboard on that tab instead of asking the model", opened.join() === "chats" && (await js(`input.value`)) === "");
  await js(`document.getElementById('log').innerHTML = ''; for (const t of ['A long answer that has to wrap onto many lines when the text is large, with a veryveryveryverylongwordthatcouldoverflowthepanel inside it. '.repeat(6)]) { const d = document.createElement('div'); d.className = 'msg bot'; d.textContent = t; document.getElementById('log').append(d); }`);
  const before = await js(`({ w: document.getElementById('stage').offsetWidth, f: parseFloat(getComputedStyle(document.querySelector('.msg')).fontSize) })`);
  w.webContents.send("prefs", { textScale: 1.4 });
  await wait(300);
  const after = await js(`(() => { const p = document.getElementById('panel'), r = p.getBoundingClientRect(); return { w: document.getElementById('stage').offsetWidth, f: parseFloat(getComputedStyle(document.querySelector('.msg')).fontSize), over: p.scrollWidth > p.clientWidth + 1, out: [...document.querySelectorAll('#head button, #form button')].filter((b) => b.getClientRects().length && (b.getBoundingClientRect().right > r.right + 1 || b.getBoundingClientRect().left < r.left - 1)).length, logFits: document.getElementById('log').clientWidth <= p.clientWidth }; })()`);
  check("text size 140%: the text and the panel grow by that factor, and no button or word is cut off sideways", after.f / before.f > 1.35 && after.w / before.w > 1.3 && !after.over && after.out === 0 && after.logFits, JSON.stringify({ before, after }));
  check("every control in the chat panel has a name a screen reader can speak", (await js(UNNAMED)).length === 0, JSON.stringify(await js(UNNAMED)));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
