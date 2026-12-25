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
const graded = [];
ipcMain.handle("companion:day", () => ({ due: "essay: tomorrow", cards: 2, focus: false }));
ipcMain.handle("companion:quiz", (_e, id, g) => (id === undefined ? [{ id: "a", q: "What is Kp?", a: "Gain", src: "w1" }, { id: "b", q: "And Ki?", a: "Integral", src: "" }] : (graded.push([id, g]), { next: "tomorrow" })));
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
  // My day: the strip, a review by keyboard only, a missed card comes round again, one press is one grade
  await js(`document.querySelectorAll('.msg').forEach((m) => (m.hidden = true)); empty.hidden = true; updateEmpty()`);
  await wait(200);
  check("an empty chat shows the day at a glance", JSON.stringify(await js(`[...document.querySelectorAll('#day-strip button')].map((b) => b.textContent)`)) === JSON.stringify(["essay: tomorrow", "2 cards to review", "Today", "Focus 25", "What can you do?"]));
  const key = async (k) => { await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`); await wait(120); };
  w.webContents.send("command", "quiz");
  await wait(300);
  check("a review starts with the question, the answer hidden, and focus on Show answer", (await js(`document.getElementById('quiz-q').textContent`)) === "What is Kp?" && (await js(`document.getElementById('quiz-a').hidden`)) && (await js(`document.activeElement.id`)) === "quiz-show");
  await key("2");
  check("no grade before the answer was seen", graded.length === 0);
  await js(`document.getElementById('quiz-show').click()`);
  await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, repeat: true }))`);
  await wait(120);
  check("a held key grades nothing", graded.length === 0 && (await js(`document.getElementById('quiz-q').textContent`)) === "What is Kp?");
  await key("1");
  check("a press grades once and moves on", JSON.stringify(graded) === '[["a","again"]]' && (await js(`document.getElementById('quiz-q').textContent`)) === "And Ki?", JSON.stringify(graded));
  await js(`document.getElementById('quiz-show').click()`); await key("3");
  check("a missed card comes round again at the end", (await js(`document.getElementById('quiz-q').textContent`)) === "What is Kp?");
  await js(`document.getElementById('quiz-show').click()`); await key("2");
  check("the review ends with what happened", (await js(`document.getElementById('quiz').hidden`)) && (await js(`bubble.textContent`)).startsWith("2 cards reviewed, 1 right the first time"), await js(`bubble.textContent`));
  w.webContents.send("prefs", { focus: { start: Date.now(), end: Date.now() + 24.5 * 60000, on: "" } });
  await wait(150);
  check("a focus session shows the minutes left on the mascot", (await js(`document.getElementById('focus-badge').textContent`)) === "25m" && !(await js(`document.getElementById('focus-badge').hidden`)));
  w.webContents.send("prefs", { focus: null });
  // where the keyboard lands when a card opens: always Deny, so a stray Enter approves nothing
  for (const [text, opts] of [["Press Return\n⚠ Return may send this message.", {}], ["1. Click “Next”", { overview: true }], ["Scroll down", { offer: "this" }]]) {
    w.webContents.send("act-card", "c1", text, opts); await wait(750);
    check(`a card (${opts.overview ? "a whole plan" : text.includes("⚠") ? "with a warning" : "a plain step"}) puts the keyboard on Deny`, (await js(`document.activeElement.id`)) === "act-no", await js(`document.activeElement.id`));
    w.webContents.send("act-card", null, "");
  }
  // a card for screen clicks shows the cut-outs, the page's own rules let them load, and the buttons stay in reach
  {
    const { nativeImage } = await import("electron");
    const src = nativeImage.createFromBitmap(Buffer.alloc(328 * 98 * 4, 200), { width: 328, height: 98 }).toDataURL();
    const shots = Array.from({ length: 6 }, (_, i) => ({ src, x: 50, y: 50, label: `${i + 1}. <b>Email</b>` }));
    w.webContents.send("act-card", "c2", "1. Click “Email”", { overview: true, shots }); await wait(750);
    const s = await js(`(() => { const seen = (id) => { const a = document.getElementById(id).getBoundingClientRect(), b = document.getElementById('act').getBoundingClientRect(); return Math.round(Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top)); }; const im = [...document.querySelectorAll('#act-shots img')], no = document.getElementById('act-no').getBoundingClientRect(), ring = document.querySelector('#act-shots i').getBoundingClientRect(), pic = im[0].getBoundingClientRect();
      return { n: im.length, ok: im.every((x) => x.naturalWidth === 328), focus: document.activeElement.id, text: seen('act-text'), pics: seen('act-shots'), reach: no.bottom <= innerHeight && no.height > 0, html: document.querySelectorAll('#act-shots b').length,
        centred: Math.abs(ring.left + ring.width / 2 - pic.left - pic.width / 2) < 2 && Math.abs(ring.top + ring.height / 2 - pic.top - pic.height / 2) < 2 }; })()`);
    check("a card shows a picture for each click, with the plan readable, Deny in reach and focused, and no label run as HTML (short window)", s.n === 6 && s.text >= 20 && s.pics >= 80 && s.ok && s.focus === "act-no" && s.reach && s.html === 0 && s.centred, JSON.stringify(s));
    w.webContents.send("act-card", null, ""); await wait(50);
    check("the input box and its draft are back after the card", await js(`document.getElementById('form').getBoundingClientRect().height > 40 && input.value.length > 0`));
    w.webContents.send("act-card", "c3", "Open the app", {}); await wait(100);
    check("the next card does not keep the old pictures", (await js(`document.querySelectorAll('#act-shots img').length`)) === 0);
    w.webContents.send("act-card", null, "");
  }
  // the "/" menu: filters as you type, arrows and Enter, a gap is left for you to fill, Escape closes only the menu
  const type = async (t) => { await js(`input.focus(); input.value = ${JSON.stringify(t)}; input.dispatchEvent(new Event('input', { bubbles: true }))`); await wait(60); };
  const press = async (k) => { await js(`input.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true }))`); await wait(120); };
  await type("/tid");
  check("the menu shows what fits", JSON.stringify(await js(`[...document.querySelectorAll('.menu-item b')].map((b) => b.textContent)`)) === '["tidy my downloads","undo tidy"]');
  await type("/find"); await press("ArrowDown"); await press("ArrowUp"); await press("Enter");
  check("an entry with a gap goes into the box with the gap selected, and is not sent", (await js(`input.value`)) === "find the pdf about …" && (await js(`input.value.slice(input.selectionStart, input.selectionEnd)`)) === "…" && (await js(`menu.hidden`)));
  await type("/st"); await press("Escape");
  check("Escape closes the menu, not the panel", (await js(`menu.hidden`)) && !(await js(`form.hidden`)));
  await type("hello /there"); check("a slash inside a sentence opens nothing", await js(`menu.hidden`));
  await js(`input.value = 'help'; form.requestSubmit()`); await wait(300);
  check("help is answered here, without the AI", (await js(`document.body.innerText`)).includes("Watch for me"));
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
