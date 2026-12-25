/**
 * Form-filling smoke test: run it with `npm run test:act` (it sets COMPANION_FAKE_SCREEN=1, and this file also
 * refuses to start the screen scenarios without it, so a test can never click the real desktop).
 *
 * Runs the real "Do it" path (companion-act.ts) on a local test form, with a hand-written model plan pushed
 * through brain.py's real check_plan + fill code and a fake details store (no real personal data). A stand-in
 * mascot page approves every card except the submit, which it denies. Checks: values landed (text, dropdown,
 * date), the password field was refused, the denied submit did not run, and the cards stopped at the denial.
 */
import { BrowserWindow, app, nativeImage } from "electron";
const APP_ID = process.platform === "darwin" ? "Spotify.app" : "spotify_spotify.desktop"; // the id format of the OS the test runs on (launchPlan checks it per OS)
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";

// The screen scenarios must use the stand-ins for GNOME's portals: with the real ones, the auto-approving stand-in
// mascot below would click and type on the real desktop. Set before companion-act.js is imported.
process.env.COMPANION_FAKE_SCREEN = "1";

app.on("window-all-closed", () => {});
// window accounting: this test used to make 57 windows, 52 open at once; a stand-in is now closed when the next is made
let created = 0, peak = 0, shown = 0;
app.on("browser-window-created", (_e, w) => { created++; peak = Math.max(peak, BrowserWindow.getAllWindows().length); w.on("show", () => shown++); });
process.on("exit", () => console.log(`windows: ${created} made, at most ${peak} open at once, ${shown} shown`));
const here = import.meta.dirname;
const FORM = `<!doctype html><title>Test form</title>
<form onsubmit="event.preventDefault(); document.title = 'SUBMITTED'">
  <label>Full name <input id="name"></label>
  <label>Country <select id="country"><option value="">Pick</option><option value="in">India</option><option value="us">USA</option></select></label>
  <label>Date of birth <input id="dob" type="date"></label>
  <label>Password <input id="pw" type="password"></label>
  <button>Submit</button>
</form>`;
const CONTINUE_FORM = `<!doctype html><title>Continue form</title>
<form onsubmit="event.preventDefault(); document.title = 'SUBMITTED'">
  <label>Full name <input id="name"></label>
  <button>Proceed</button>
</form>`; // a submit button whose label does not look like one
const DYNAMIC_FORM = `<!doctype html><title>Dynamic form</title>
<form onsubmit="event.preventDefault(); document.title = 'SUBMITTED'">
  <label>Full name <input id="name" oninput="document.getElementById('go').type = 'submit'"></label>
  <button id="go" type="button">Proceed</button>
</form>`; // typing in the field turns the harmless button into a submit button
const SWAP_FORM = `<!doctype html><title>Swap form</title>
<button id="swap" onclick="document.getElementById('f').outerHTML = '<form id=f><label>Full name <input id=name2></label></form>'">Next</button>
<form id="f"><label>Full name <input id="name"></label></form>`; // clicking Next replaces the form with another that looks the same
const POINTER_FORM = `<!doctype html><title>Pointer form</title>
<form onsubmit="event.preventDefault(); document.title = 'SUBMITTED:' + document.getElementById('n').value">
  <input type="hidden" id="n" value="0">
  <label>Full name <input id="name"></label>
  <button id="go" type="button" onmousedown="this.type = 'submit'"
    onclick="document.getElementById('n').value = Number(document.getElementById('n').value) + 1">Proceed</button>
</form>`; // a pointer handler turns the button into a submit control AFTER any check; each click counts itself
const NOGUARD_FORM = POINTER_FORM.replace("<form ", "<script>document.addEventListener = function () { throw new Error('no listeners'); };</script><form "); // the submit guard cannot be installed
const SLEEP_FORM = POINTER_FORM.replace("onmousedown=\"this.type = 'submit'\"", "onmousedown=\"var x = new XMLHttpRequest(); x.open('GET', '/sleep', false); x.send(); this.type = 'submit'\""); // Sleep arrives during the click
const DEST_FORM = POINTER_FORM.replace('<form ', '<form action="/a" ').replace('id="go"', 'id="go" formaction="/a"');
const searchForm = (method, extra = "") => `<!doctype html><title>Search page</title><form role="search" method="${method}" action="/results">${extra}<label>Query <input type="search" name="q" id="q"></label><button>Search</button></form>`;
const WIZ1 = `<!doctype html><title>Wizard 1</title><label>Full name <input id="name"></label><label>Nickname <input id="nick"></label><button type="button" onclick="location = '/wiz2'">Next</button>`;
const WIZ2 = `<!doctype html><title>Wizard 2</title><form onsubmit="event.preventDefault(); document.title = 'SUBMITTED'"><label>Email <input id="em"></label><button>Submit</button></form>`;
const FORMACT_FORM = POINTER_FORM.replace('<form ', '<form id="the" action="/a" '); // only the FORM's action changes (the button has no formaction)
const STOP_FORM = POINTER_FORM.replace('<form ', '<form id="the" ').replace('<input id="name">', '<input id="name"><input name="getRootNode"><input name="requestSubmit">').replace("</form>", "</form><script>document.getElementById('the').addEventListener('submit', (e) => e.stopImmediatePropagation(), true);</script>"); // a form listener that hides the event from later ones
const VALID_FORM = POINTER_FORM.replace('<input id="name">', '<input id="name" required value="x">'); // browser validation can stop a submission
const STORE = { "name.full": "Test Person", "address.country": "India", dob: "2001-02-03", bio: "b".repeat(2500) }; // fake

const failures = [];
const check = (label, ok, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(label);
};

async function run() {
  // no form at all: plain buttons whose own script could send what was typed
  const SCRIPT_FORM = `<!doctype html><title>Script form</title><label>Full name <input id=n></label>` +
    ["Back", "Previous", "Next", "Carry on"].map((b) => `<button type=button onclick="document.title='SENT '+n.value">${b}</button>`).join("");
  const server = createServer((q, r) => r.end(q.url === "/continue" ? CONTINUE_FORM : q.url === "/dynamic" ? DYNAMIC_FORM : q.url === "/script" ? SCRIPT_FORM : q.url === "/swap" ? SWAP_FORM : q.url === "/pointer" ? POINTER_FORM : q.url === "/noguard" ? NOGUARD_FORM : q.url === "/sleep" ? (abortAct(), "ok") : q.url === "/sleepform" ? SLEEP_FORM : q.url === "/dest" ? DEST_FORM : q.url === "/valid" ? VALID_FORM : q.url.startsWith("/results") ? "<!doctype html><title>Results</title>ok" : q.url === "/gsearch" ? searchForm("get") : q.url === "/psearch" ? searchForm("post") : q.url === "/gsearch-pw" ? searchForm("get", "<input type=password name=p>") : q.url === "/wiz1" ? WIZ1 : q.url === "/wiz2" ? WIZ2 : q.url === "/formact" ? FORMACT_FORM : q.url === "/stop" ? STOP_FORM : FORM)).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${server.address().port}/`;

  // stand-in for the mascot page: the real preload, auto-answering cards
  const mascot = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await mascot.loadURL("data:text/html," + encodeURIComponent(`<script>
    window.companion.onActCard((id, text, opts) => id && setTimeout(() =>
      window.companion.actDecide(id, opts.overview ? true : !text.includes("Submit")), 20)); // overview: step by step
  </script>`));

  // the model list a key returns: chat models only, cheap and fast first, aliases ahead of pinned versions
  {
    const { chatModel, sortModels } = await import("../dist/companion-settings.js");
    const G = ["generateContent"];
    const raw = [
      { name: "models/gemini-pro-latest", supportedGenerationMethods: G }, { name: "models/gemini-2.5-flash-lite-001", supportedGenerationMethods: G },
      { name: "models/gemini-flash-latest", supportedGenerationMethods: G }, { name: "models/gemini-flash-lite-latest", supportedGenerationMethods: G },
      { name: "models/gemini-embedding-001", supportedGenerationMethods: ["embedContent"] }, { name: "models/gemini-2.5-flash-preview-tts", supportedGenerationMethods: G },
      { name: "models/gemini-2.5-flash-image", supportedGenerationMethods: G }, { name: "models/gemini-live-2.5-flash", supportedGenerationMethods: G },
      { name: "models/imagen-4", supportedGenerationMethods: ["predict"] }, { name: "models/gemini-2.5-flash-001", supportedGenerationMethods: G },
    ];
    const order = sortModels(raw.flatMap(chatModel)).map((m) => m.name);
    check("model list keeps chat models, cheap first", JSON.stringify(order) === JSON.stringify(["gemini-flash-lite-latest", "gemini-2.5-flash-lite-001", "gemini-flash-latest", "gemini-2.5-flash-001", "gemini-pro-latest"]), JSON.stringify(order));
  }

  const { act, registerAct } = await import("../dist/companion-act.js");
  const browser = await import("../dist/browser/window.js");
  registerAct(() => mascot);
  let sentToModel = "";
  const request = async (msg) => {
    sentToModel = JSON.stringify(msg);
    const ref = (name) => msg.page.fields.find((f) => f.name.includes(name))?.ref;
    const raw = JSON.stringify({ say: "Filling it in.", actions: [
      { do: "fill", ref: ref("Full name"), value: "{{name.full}}" },
      { do: "fill", ref: ref("Country"), value: "{{address.country}}" },
      { do: "fill", ref: ref("Date of birth"), value: "{{dob}}" },
      { do: "fill", ref: ref("Password"), value: "{{name.full}}" }, // must be refused by the page-side guard
      { do: "click", ref: ref("Submit") },
    ] });
    const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"], d["page"])))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw, store: STORE, page: msg.page }) }));
  };

  const r = await act(`fill my details at ${url}`, { request, mascot: () => mascot });
  console.log("result", JSON.stringify({ done: r.done?.length, skipped: r.skipped?.length, error: r.error }));
  const snap = await browser.snapshotPage({ includeOffscreen: true });
  const value = (name) => browser.callRef(snap.nodes.find((n) => n.name.includes(name)).ref, "function () { return this.value }");
  check("text field filled from the store", (await value("Full name")) === "Test Person");
  check("dropdown matched by option text", (await value("Country")) === "in");
  check("date set in code", (await value("Date of birth")) === "2001-02-03");
  check("password field left empty", (await value("Password")) === "");
  check("password refusal reported", r.skipped.some((s) => s.includes("password")), r.skipped.join(" | "));
  check("denied submit did not run", browser.pageInfo().title === "Test form", browser.pageInfo().title);
  check("denial stopped the plan", r.skipped.some((s) => s.includes("not approved")) && r.done.length === 3, JSON.stringify(r));
  check("model saw no stored value", !sentToModel.includes("Test Person") && !sentToModel.includes("2001"));

  // "Approve all" on the first card: the other fills run without cards, the submit still asks (and is denied)
  const all = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await all.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = [];
    window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), setTimeout(() =>
      window.companion.actDecide(id, opts.overview ? "all" : !text.includes("Submit")), 20)));
  </script>`));
  registerAct(() => all);
  await browser.open(url);
  const r2 = await act(`fill my details at ${url}`, { request, mascot: () => all });
  const cards = await all.webContents.executeJavaScript("window.cards");
  check("overview card lists every step with its value", cards[0].includes("1. Fill") && cards[0].includes("Test Person") && cards[0].includes("asks again"), cards[0]);
  check("approve all: no card per fill, the submit still asked", cards.length === 2 && cards[1].includes("Submit"), JSON.stringify(cards));
  check("approve all: fills done, submit not run", r2.done.length === 3 && browser.pageInfo().title === "Test form", JSON.stringify(r2));


  // ---- helpers for the scenarios below ----
  const planVia = (raw, page) => { // a hand-written model plan through brain.py's real check_plan
    const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"], d["page"])))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw, store: STORE, page: page ?? null }) }));
  };
  // a stand-in mascot page: the overview card is answered "all"; other cards by `rule` (a JS expression using `text`)
  let lastStandIn = null;
  const standIn = async (rule, delay = 20) => {
    // one hidden window is reused: the page is simply loaded again with the next rule (a new window per scenario piled up to 52)
    if (!lastStandIn || lastStandIn.isDestroyed()) lastStandIn = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
    const w = lastStandIn;
    await w.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = []; window.cardAt = [];
      window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), window.cardAt.push(Date.now()), setTimeout(() =>
        window.companion.actDecide(id, opts.overview ? "all" : (${rule})), ${delay})));
    </script>`));
    registerAct(() => w);
    return w;
  };
  const cardsOf = (w) => w.webContents.executeJavaScript("window.cards");
  const { fakeSent, fakeStats, fakeHooks, closePageWindow, abortAct, setScreenMode, screenModeOn, secretField } = await import("../dist/companion-act.js");

  // permission modes: "auto" asks nothing except the submit, "manual" has no overview, one card per step
  {
    const { setPermission } = await import("../dist/companion-act.js");
    for (const [mode, want] of [["auto", (c) => c.length === 1 && c[0].includes("Proceed")], ["manual", (c) => c.length === 2 && !c[0].includes("asks again") && c[1].includes("Proceed")]]) {
      setPermission(mode);
      const w = await standIn('!text.includes("Proceed")');
      const r = await act(`fill my name at ${url}continue`, { request: async (msg) => {
        const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
        return planVia(JSON.stringify({ say: "ok", actions: [{ do: "fill", ref: ref("Full name"), value: "{{name.full}}" }, { do: "click", ref: ref("Proceed", "button") }] }), msg.page);
      }, mascot: () => w });
      const c = await cardsOf(w);
      check(`permission "${mode}": cards as expected, the submit still asks and is not sent when denied`, want(c) && browser.pageInfo().title === "Continue form" && r.done.length === 1, JSON.stringify([c, r]));
    }
    setPermission("plan");
  }

  // a form's submit button called "Proceed": after Approve all it still gets its own card (checked in the page)
  {
    const w = await standIn('!text.includes("Proceed")');
    const r = await act(`fill my name at ${url}continue`, { request: async (msg) => {
      const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
      return planVia(JSON.stringify({ say: "ok", actions: [{ do: "fill", ref: ref("Full name"), value: "{{name.full}}" }, { do: "click", ref: ref("Proceed", "button") }] }), msg.page);
    }, mascot: () => w });
    const c = await cardsOf(w);
    check("submit button without a submit label asks separately", c.length === 2 && c[1].includes("Proceed") && c[0].includes("asks again"), JSON.stringify(c));
    check("...and denying it did not submit", browser.pageInfo().title === "Continue form" && r.done.length === 1, JSON.stringify([browser.pageInfo().title, r]));
  }

  // the screen: plan what is visible, scroll, look again; "Approve all" covers the clicks of the look it was given for
  const plans = [
    { say: "Filling what I can see.", more: true, actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "{{name.full}}" },
      { do: "scroll", x: 500, y: 600, amount: 5 }] },
    { say: "", more: false, actions: [{ do: "click", x: 400, y: 500, what: "City" }, { do: "type", text: "{{address.country}}" }] },
  ];
  const asked = [];
  const screenRequest = async (msg) => {
    asked.push(msg.done ?? null);
    const raw = JSON.stringify(plans[asked.length - 1] ?? { actions: [] });
    const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"])))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw, store: STORE }) }));
  };
  const scr = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await scr.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = [];
    window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), setTimeout(() => window.companion.actDecide(id, opts.overview ? "all" : true), 20)));
  </script>`));
  registerAct(() => scr);
  await closePageWindow();
  const r3 = await act("fill all the fields on the screen", { request: screenRequest, mascot: () => scr });
  const scrCards = await scr.webContents.executeJavaScript("window.cards");
  check("screen: two passes, each asks for its own clicks (Approve all does not cover a screen nobody saw)", asked.length === 2 && scrCards.length === 2 && scrCards[1].includes("City"), JSON.stringify({ asked, scrCards }));
  check("screen: the second look knows what is filled", JSON.stringify(asked[1]) === JSON.stringify(["Email"]), JSON.stringify(asked));
  check("screen: clicked, typed and scrolled", JSON.stringify(fakeSent.map((m) => Object.keys(m)[0])) === JSON.stringify(["click", "type", "scroll", "click", "type"]), JSON.stringify(fakeSent));
  check("screen: summary pairs field and value", JSON.stringify(r3.done) === JSON.stringify(["Email: Test Person", "City: India"]), JSON.stringify(r3));

  // Return and typed newlines press Return (submit or send): each needs its own card even after Approve all
  {
    fakeSent.length = 0;
    const w = await standIn("true");
    const raw = JSON.stringify({ say: "typing", actions: [{ do: "click", x: 400, y: 300, what: "Message" }, { do: "type", text: "hello" },
      { do: "key", name: "Return" }, { do: "click", x: 400, y: 500, what: "Notes" }, { do: "type", text: "a\nb" }] });
    await act("write a message", { request: async () => planVia(raw), mascot: () => w });
    const c = await cardsOf(w);
    check("Return and a typed newline each get their own card", c.length === 3 && c[1].includes("Press Return") && c[2].includes("Type") && c[2].includes("⚠"), JSON.stringify(c));
    check("...and ran only after approval", fakeSent.some((m) => m.key === "Return"));
  }

  // a "Send" click on the screen asks separately after Approve all, and a denied step does not run
  {
    fakeSent.length = 0;
    const w = await standIn('!text.includes("Send")');
    const raw = JSON.stringify({ say: "x", actions: [{ do: "click", x: 400, y: 300, what: "Message" }, { do: "type", text: "hi" },
      { do: "click", x: 600, y: 700, what: "Send message" }] });
    const r = await act("write a message", { request: async () => planVia(raw), mascot: () => w });
    const c = await cardsOf(w);
    check("screen: a Send click gets its own card", c.length === 2 && c[1].includes("Send") && c[1].includes("⚠"), JSON.stringify(c));
    check("screen: denied, so it was not clicked", fakeSent.length === 2 && r.skipped.some((x) => x.includes("not approved")), JSON.stringify({ n: fakeSent.length, r }));
  }
  // labels that mean a secret code, in the browser's field check
  check("secretField: code and card labels", ["Enter your security code", "One time code", "TOTP", "2FA code", "CSC", "Verification code", "OTP"]
    .every((hint) => secretField({ type: "text", hint })) && !secretField({ type: "text", hint: "Full name" }) && !secretField({ type: "text", hint: "Pin code" }));

  // a button that BECOMES a submit control while the plan runs (typing flips its type): checked again before the click
  {
    const w = await standIn('!text.includes("Proceed")');
    const r = await act(`fill my name at ${url}dynamic`, { request: async (msg) => {
      const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
      return planVia(JSON.stringify({ say: "ok", actions: [{ do: "fill", ref: ref("Full name"), value: "Sam" }, { do: "click", ref: ref("Proceed", "button") }] }), msg.page);
    }, mascot: () => w });
    const c = await cardsOf(w);
    check("a button that turns into a submit mid-plan asks before the click", c.length === 2 && !c[0].includes("asks again") && c[1].includes("Proceed") && c[1].includes("⚠"), JSON.stringify(c));
    check("...and denying it did not submit", browser.pageInfo().title === "Dynamic form" && r.skipped.some((x) => x.includes("not approved")), JSON.stringify([browser.pageInfo().title, r]));
  }

  // the button turns into a submit control DURING the approval wait (after the card, before the click): asked again
  {
    const w = await standIn('!text.includes("\\u26a0")'); // the first, plain card is approved; the warning card is denied (an escape: the stand-in page has no charset)
    fakeHooks.beforePageEffect = async (step) => { if (step.do === "click") await browser.callRef(step.ref, "function () { this.type = 'submit' }"); };
    const r = await act(`click it at ${url}dynamic`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.beforePageEffect = undefined;
    const c = await cardsOf(w);
    check("a button that becomes a submit during the approval wait asks again", c.length === 2 && !c[0].includes("⚠") && c[1].includes("⚠"), JSON.stringify(c));
    check("...and denying it did not submit", browser.pageInfo().title === "Dynamic form" && r.skipped.some((x) => x.includes("not approved")), JSON.stringify([browser.pageInfo().title, r]));
  }

  // Sleep during the browser helpers' own waits: the typing, the scroll or the click is never dispatched
  for (const [at, what] of [["type-start", "typing"], ["scroll", "the scroll"], ["click-move", "the mouse press"]]) {
    const w = await standIn("true");
    fakeHooks.duringHelper = (where) => where === at && abortAct(); // right after the helper's own wait, before its effect
    const r = await act(`fill my name at ${url}continue`, { request: async (msg) => {
      const ref = (nm, role) => msg.page.fields.find((f) => f.name.includes(nm) && (!role || f.role === role))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "fill", ref: ref("Full name"), value: "{{name.full}}" }, { do: "click", ref: ref("Proceed", "button") }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.duringHelper = undefined;
    const snap = await browser.snapshotPage({ includeOffscreen: true });
    const name = await browser.callRef(snap.nodes.find((x) => x.name.includes("Full name")).ref, "function () { return this.value }");
    const ok = at === "type-start" ? name === "" : name === "Test Person";
    check(`sleep during the helper wait stops ${what}`, ok && browser.pageInfo().title === "Continue form" && r.skipped.some((x) => x.includes("went to sleep")), JSON.stringify([name, browser.pageInfo().title, r]));
  }

  // a button that becomes a submit control WHILE it is scrolled into view (the last moment before the press)
  {
    const w = await standIn('!text.includes("\\u26a0")');
    fakeHooks.afterScroll = async (run) => { await run("function () { this.type = 'submit' }"); }; // during the scroll
    let flipRef = 0;
    const r = await act(`click it at ${url}dynamic`, { request: async (msg) => {
      flipRef = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref: flipRef }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.afterScroll = undefined;
    const c = await cardsOf(w);
    check("a button that becomes a submit while scrolling asks before the press", c.length === 2 && !c[0].includes("\u26a0") && c[1].includes("\u26a0") && browser.pageInfo().title === "Dynamic form" && r.skipped.some((x) => x.includes("not approved")), JSON.stringify([c, browser.pageInfo().title, r]));
  }

  // a page script turns the button into a submit control from a POINTER handler, after every check: the submission is
  // blocked during the click and the click is put to the user instead
  {
    const w = await standIn('!text.includes("\\u26a0")');
    const r = await act(`click it at ${url}pointer`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    const c = await cardsOf(w);
    check("a button flipped by a pointer handler cannot submit unapproved", c.length === 2 && c[1].includes("\u26a0") && browser.pageInfo().title === "Pointer form" && r.skipped.some((x) => x.includes("not approved")), JSON.stringify([c, browser.pageInfo().title, r]));
  }

  // ...and when the user APPROVES the held submission it is resumed, not re-clicked: the click's own handler (it counts)
  // has run exactly once
  {
    const w = await standIn("true");
    await act(`click it at ${url}pointer`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    check("an approved, held submission is resumed without clicking again", browser.pageInfo().title === "SUBMITTED:1", browser.pageInfo().title);
  }

  // no submit guard, no click: the click is put to the user (declined here), never made unguarded
  {
    const w = await standIn('!text.includes("\\u26a0")');
    const r = await act(`click it at ${url}noguard`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    const c = await cardsOf(w);
    check("a click whose submit guard cannot be installed is asked first, not made", c.length === 2 && c[1].includes("\u26a0") && browser.pageInfo().title === "Pointer form" && r.done.length === 0, JSON.stringify([c, browser.pageInfo().title, r]));
  }

  // Sleep while the guarded click runs: the held submission is dropped and no approval card for the old plan opens
  {
    const w = await standIn("true");
    const r = await act(`click it at ${url}sleepform`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    const c = await cardsOf(w);
    check("Sleep during a guarded click opens no approval card and sends nothing", c.every((x) => !x.includes("\u26a0")) && browser.pageInfo().title === "Pointer form" && r.done.length === 1 && r.skipped.some((x) => x.includes("went to sleep")), JSON.stringify([c, browser.pageInfo().title, r]));
  }

  // held submissions that must not go out, each reported for its own reason
  for (const [what, route, setup, expect] of [
    ["its destination changed while the user was asked", "dest", (ref) => { fakeHooks.beforeResume = async () => { await browser.callRef(ref(), "function () { this.formAction = '/b' }"); }; }, "page changed"],
    ["only the form's action changed while the user was asked", "formact", (ref) => { fakeHooks.beforeResume = async () => { await browser.callRef(ref(), "function () { this.form.setAttribute('action', '/b') }"); }; }, "page changed"],
    ["the page's own validation stopped it", "valid", () => {}, "checks stopped"],
  ]) {
    const w = await standIn("true");
    let buttonRef = 0, nameRef = 0;
    setup(() => buttonRef);
    if (route === "valid") fakeHooks.beforeResume = async () => { await browser.callRef(nameRef, "function () { this.value = '' }"); };
    const r = await act(`click it at ${url}${route}`, { request: async (msg) => {
      buttonRef = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      nameRef = msg.page.fields.find((f) => f.name.includes("Full name"))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref: buttonRef }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.beforeResume = undefined;
    check(`a held submission is not sent when ${what}`, browser.pageInfo().title === "Pointer form" && r.done.length === 1 && r.skipped.length === 1 && r.skipped[0].includes(expect), JSON.stringify([browser.pageInfo().title, r]));
  }

  // a form listener that hides the submit event from later listeners does not make an approved submission look refused
  {
    const w = await standIn("true");
    const r = await act(`click it at ${url}stop`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref }] }), msg.page);
    }, mascot: () => w });
    check("an approved submission is reported as sent even if the form hides its submit event", r.skipped.length === 0 && r.done.length === 1, JSON.stringify(r));
  }

  // ...nor when the page moved the form into a shadow root while the user was asked
  {
    const w = await standIn("true");
    let buttonRef = 0;
    fakeHooks.beforeResume = async () => { await browser.callRef(buttonRef, "function () { const h = document.createElement('div'); document.body.appendChild(h); h.attachShadow({ mode: 'open' }).appendChild(this.form); }"); };
    const r = await act(`click it at ${url}pointer`, { request: async (msg) => {
      buttonRef = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref: buttonRef }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.beforeResume = undefined;
    check("a held submission is reported as sent when the form moved into a shadow root", r.skipped.length === 0 && r.done.length === 1, JSON.stringify(r));
  }

  // the held submission is not sent if its button is no longer a valid submitter (never without the submitter), and
  // not if Sleep came while it waited
  for (const [what, setup] of [
    ["the button changed back while the user was asked", (ref) => { fakeHooks.beforeResume = async () => { await browser.callRef(ref(), "function () { this.type = 'button' }"); }; }],
    ["Sleep came while it waited", () => { fakeHooks.duringHelper = (where) => where === "resume" && abortAct(); }],
  ]) {
    const w = await standIn("true");
    let buttonRef = 0;
    setup(() => buttonRef);
    const r = await act(`click it at ${url}pointer`, { request: async (msg) => {
      buttonRef = msg.page.fields.find((f) => f.name.includes("Proceed") && f.role === "button")?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref: buttonRef }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.beforeResume = undefined;
    fakeHooks.duringHelper = undefined;
    check(`a held submission is not sent when ${what}`, browser.pageInfo().title === "Pointer form" && r.done.length === 1 && r.skipped.length === 1, JSON.stringify([browser.pageInfo().title, r]));
  }

  // "open Spotify and play ...": three looks. Auto asks nothing for it; in the plan mode the launch has its own card
  // (even after Approve all), and nothing is opened when it is denied
  for (const [mode, rule, wantLaunched] of [["auto", "true", 1], ["plan", "!text.includes('Open the app')", 0]]) {
    const { setPermission, fakeLaunched } = await import("../dist/companion-act.js");
    setPermission(mode);
    fakeLaunched.length = 0; fakeSent.length = 0;
    const apps = [{ id: APP_ID, name: "Spotify", generic: "Music Player" }];
    const looks = [
      { say: "Opening Spotify.", more: true, actions: [{ do: "launch", app: "spotify" }, { do: "click", x: 1, y: 1, what: "blind" }] },
      { say: "Searching.", more: true, actions: [{ do: "click", x: 500, y: 100, what: "Search" }, { do: "type", text: "diljit dosanjh" }, { do: "key", name: "Return" }] },
      { say: "Playing.", more: false, actions: [{ do: "click", x: 400, y: 500, what: "Play" }] },
    ];
    const seen = [];
    const request = async (msg) => {
      seen.push(msg.done ?? null);
      const py = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"], None, d["apps"])))`;
      return JSON.parse(execFileSync("python3", ["-I", "-c", py], { input: JSON.stringify({ raw: JSON.stringify(looks[seen.length - 1] ?? { actions: [] }), store: STORE, apps }) }));
    };
    const w2 = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
    await w2.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = [];
      window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), setTimeout(() => window.companion.actDecide(id, opts.overview ? "all" : (${rule})), 20)));
    </script>`));
    registerAct(() => w2);
    await closePageWindow();
    const r = await act("open spotify and play diljit dosanjh", { request, mascot: () => w2 });
    const cards = await w2.webContents.executeJavaScript("window.cards");
    setPermission("plan");
    if (wantLaunched) {
      check("open an app and play: three looks, launched once, the blind step dropped", seen.length === 3 && fakeLaunched.join() === APP_ID && r.done.length >= 3, JSON.stringify({ seen, fakeLaunched, r }));
      check("...Auto asked only for the clicks on the screen, once per look: not for the launch, not for the search's Return", cards.length === 2 && cards[0].includes("Click “Search”") && cards[1].includes("Click “Play”"), JSON.stringify(cards));
      check("...later looks know what was already done", seen[1]?.includes("Open the app “Spotify”") && seen[2]?.some((d) => d.includes("Return")), JSON.stringify(seen));
      check("...the clicks and typing reached the screen helper after the launch", JSON.stringify(fakeSent.map((m) => Object.keys(m)[0])) === JSON.stringify(["click", "type", "key", "click"]), JSON.stringify(fakeSent));
    } else {
      check("a denied launch opens nothing and stops", fakeLaunched.length === 0 && seen.length === 1 && fakeSent.length === 0, JSON.stringify({ seen, fakeLaunched, fakeSent, r }));
    }
  }

  // battery mode: the power supply is read as it is, and unplugged means one step calmer
  {
    const { onBattery, effectiveActivity } = await import("../dist/companion-power.js");
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const mk = (parts) => {
      const root = mkdtempSync(join(tmpdir(), "ps-"));
      for (const [name, files] of Object.entries(parts)) { mkdirSync(join(root, name)); for (const [f, v] of Object.entries(files)) writeFileSync(join(root, name, f), v + "\n"); }
      return root;
    };
    const bat = { type: "Battery", status: "Discharging" };
    check("discharging with no mains is on battery", onBattery(mk({ BAT0: bat, AC: { type: "Mains", online: "0" } })) === true);
    check("mains online, or a full battery, is not", onBattery(mk({ BAT0: bat, AC: { type: "Mains", online: "1" } })) === false && onBattery(mk({ BAT0: { type: "Battery", status: "Full" } })) === false);
    check("no power supply information (a desktop) is not battery", onBattery(mk({})) === false && onBattery("/nonexistent") === false);
    check("a wireless mouse's battery (scope Device) does not make a desktop look unplugged", onBattery(mk({ hidpp_battery_0: { type: "Battery", status: "Discharging", scope: "Device" } })) === false && onBattery(mk({ BAT0: { type: "Battery", status: "Discharging", scope: "System" } })) === true);
    check("saving power makes it one step calmer", effectiveActivity("lively", true) === "normal" && effectiveActivity("normal", true) === "calm" && effectiveActivity("lively", false) === "lively");
  }

  // screenshots are shrunk for the model: wide captures to 1366 px JPEG, small ones left alone, and the result decodes
  {
    const { shrinkImage } = await import("../dist/companion-image.js");
    const { nativeImage } = await import("electron");
    const bmp = (w, h) => nativeImage.createFromBitmap(Buffer.alloc(w * h * 4, 180), { width: w, height: h }).toPNG();
    const big = shrinkImage(bmp(2400, 1350));
    const bigSize = nativeImage.createFromBuffer(Buffer.from(big.data, "base64")).getSize();
    check("a 2400 px capture is sent as a 1366 px JPEG", big.mime === "image/jpeg" && bigSize.width === 1366 && bigSize.height === 768, JSON.stringify([big.mime, bigSize]));
    const small = shrinkImage(bmp(800, 450));
    check("a small capture keeps its size", nativeImage.createFromBuffer(Buffer.from(small.data, "base64")).getSize().width === 800);
  }

  // local commands: exact grammar only, and the dangerous near-misses are refused (everything else goes to the model)
  {
    const { parseLocal } = await import("../dist/companion-local.js");
    const yes = [["Pause the music please", "media"], ["stop the music", "media"], ["resume the song", "media"], ["play", "media"], ["next song", "media"], ["volume 30", "volume"], ["set the volume to 100%", "volume"], ["mute", "volume"], ["turn it down", "volume"],
      ["dark mode", "theme"], ["switch to light theme", "theme"], ["timer 10 min", "timer"], ["remind me in 20 minutes to stretch", "timer"], ["open https://example.com/a?b=1", "open"],
      ["open my downloads folder", "open"], ["battery", "status"], ["how much disk space do i have", "status"], ["am i online", "status"], ["summarize my clipboard", "clipboard"], ["what's playing", "media"]];
    check("the assistant's own name is ignored like \"hey\"", parseLocal("hey max pause", "Max")?.kind === "media" && parseLocal("max pause")?.kind !== "media");
    for (const [t, kind] of yes) check(`local: "${t}" is ${kind}`, parseLocal(t)?.kind === kind, JSON.stringify(parseLocal(t)));
    const no = ["continue", "resume", "stop", "last", "volume 500", "timer 0 seconds", "timer 3 days", "remind me in 2 days to x", "open file:///etc/passwd", "open javascript:alert(1)", "open ~/.ssh", "open my downloads folder and delete everything",
      "play some diljit dosanjh", "pause the build", "set volume to loud", "open /usr/bin/xterm", "dark mode settings for my website", "what is the volume of a sphere", "reminder"];
    for (const t of no) check(`local: "${t}" is left to the model`, parseLocal(t) === null, JSON.stringify(parseLocal(t)));
    const { trackOf } = await import("../dist/companion-local.js");
    const t1 = trackOf(`(<{'mpris:trackid': <'/x'>, 'xesam:artist': <['Queen']>, 'xesam:title': <"Don't Stop Me Now">}>,)`), t2 = trackOf(`{'xesam:artist': <['Diljit Dosanjh']>, 'xesam:title': <'Lover'>}`);
    check("what's playing reads titles with an apostrophe and plain ones", t1.title === "Don't Stop Me Now" && t1.artist === "Queen" && t2.title === "Lover" && t2.artist === "Diljit Dosanjh", JSON.stringify([t1, t2]));
    const rem = parseLocal("remind me in 5 minutes to call $(rm -rf ~) now");
    check("a reminder's text loses $ and backticks (and is only ever an argument, never a shell command)", rem?.kind === "timer" && !/[$`]/.test(rem.note) && rem.seconds === 300, JSON.stringify(rem));
  }

  // macOS and Windows: which command each local action would run (a fake `run` records them; nothing is executed)
  {
    const { runLocal } = await import("../dist/companion-local.js");
    const { launchPlan } = await import("../dist/companion-act.js");
    const { pythonCmd, features } = await import("../dist/platform.js");
    const calls = [];
    const fake = (out = "") => async (cmd, args) => (calls.push([cmd, ...args]), out);
    const go = async (os, a, out, extra = {}) => { calls.length = 0; const r = await runLocal(a, { os, run: fake(out), ...extra }); return { r, c: calls.map((x) => x.join(" ")) }; };
    let t = await go("darwin", { kind: "volume", op: "set", pct: 30 }, "30");
    check("mac volume: osascript sets it, with a number only", t.c[0] === "osascript -e set volume output volume 30", t.c.join("|"));
    t = await go("darwin", { kind: "media", op: "Next" }, "true");
    check("mac media: the running player gets the AppleScript verb", t.c.at(-1) === 'osascript -e tell application "Spotify" to next track', t.c.join("|"));
    t = await go("darwin", { kind: "theme", dark: true });
    check("mac dark mode: System Events appearance", /set dark mode to true$/.test(t.c[0]), t.c[0]);
    t = await go("darwin", { kind: "status", what: "battery" }, " -InternalBattery-0 (id=1)\t87%; discharging; 3:10 remaining present: true");
    check("mac battery is read from pmset", t.r.say === "Battery 87%, discharging.", t.r.say);
    t = await go("win32", { kind: "media", op: "PlayPause" });
    check("windows media: one media key press through PowerShell", t.c[0].startsWith("powershell.exe -NoProfile") && t.c[0].includes("keybd_event(179,0,0") && t.c[0].includes("keybd_event(179,0,2"), t.c[0]);
    t = await go("win32", { kind: "volume", op: "set", pct: 20 });
    check("windows volume set: 50 down presses then 10 up presses (2% each)", (t.c[0].match(/keybd_event\(174,0,0/g) ?? []).length === 50 && (t.c[0].match(/keybd_event\(175,0,0/g) ?? []).length === 10);
    t = await go("win32", { kind: "theme", dark: false });
    check("windows light mode: both registry values set to 1", /AppsUseLightTheme -Value 1.*SystemUsesLightTheme -Value 1/.test(t.c[0]), t.c[0]);
    let reminded = null;
    t = await go("win32", { kind: "timer", seconds: 600, note: "stretch" }, "", { remind: (sec, note) => (reminded = [sec, note]) });
    check("a reminder off Linux runs inside Clawd (no scheduler command)", t.c.length === 0 && reminded?.[0] === 600 && /10 min/.test(t.r.say), JSON.stringify(reminded));
    const opened = [];
    await go("darwin", { kind: "open", target: "https://example.com", label: "a link" }, "", { open: async (x) => opened.push(x) });
    check("open goes through Electron's shell, not a command", opened[0] === "https://example.com");
    check("launch plan per OS", JSON.stringify([launchPlan("spotify.desktop", "linux"), launchPlan("Spotify.app", "darwin"), launchPlan("../x.lnk", "win32"), launchPlan("a/b.app", "darwin"), launchPlan("-x.app", "darwin"), launchPlan("Café.app", "darwin")?.args[1]]) ===
      JSON.stringify([{ cmd: "gtk-launch", args: ["spotify"] }, { cmd: "open", args: ["-a", "Spotify.app"] }, null, null, null, "Café.app"]));
    const savedPy = process.env.COMPANION_PYTHON; delete process.env.COMPANION_PYTHON;
    check("python lookup: the installer's .python file wins, then the OS name", pythonCmd("win32", "/nonexistent") === "python" && pythonCmd("darwin", "/nonexistent") === "python3");
    if (savedPy !== undefined) process.env.COMPANION_PYTHON = savedPy;
    check("Linux-only features are off elsewhere", !features("win32").agyBackend && !features("win32").screenControl && features("darwin").screenControl && features("linux").wakeWord && features("darwin").wakeWord && !features("win32").wakeWord);
  }

  // Enter and Search judged by what they do: a search runs without a card, a message or a POST does not
  {
    const { returnVerdict, safeSearch, setPermission } = await import("../dist/companion-act.js");
    const rv = [
      ["search for lofi on youtube", "Search", false, "search"], ["play diljit dosanjh", "Full name", false, "search"], ["open the downloads page", "Address bar", false, "unknown"], ["do it", "Search", false, "unknown"], ["open the sign-up page", "Search", false, "unknown"],
      ["reply hi to sam", "Search", false, "compose"], ["search the chat", "Message", false, "compose"], ["search for cats on slack", "Search", false, "compose"],
      ["search for my email", "Search", true, "compose"], ["do it", "Full name", false, "unknown"],
    ];
    for (const [req, field, personal, want] of rv) check(`Enter: "${req}" in "${field}"${personal ? " (personal)" : ""} is ${want}`, returnVerdict(req, field, personal) === want, returnVerdict(req, field, personal));
    const g = { submits: true, method: "get", search: true, secret: false };
    check("a GET search form is only a search; POST, passwords, personal values and strong labels are not",
      safeSearch(g, "Search", false) && !safeSearch({ ...g, method: "post" }, "Search", false) && !safeSearch({ ...g, secret: true }, "Search", false) && !safeSearch(g, "Search", true) && !safeSearch(g, "Buy now", false));
    for (const [route, want, extra] of [["gsearch", 0, "navigates"], ["psearch", 1, "asks, naming the POST"], ["gsearch-pw", 1, "asks (a password field)"]]) {
      setPermission("auto");
      const w = await standIn("false");
      await act(`search for cats at ${url}${route}`, { request: async (msg) => {
        const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
        return planVia(JSON.stringify({ say: "x", more: false, actions: [{ do: "fill", ref: ref("Query"), value: "cats" }, { do: "click", ref: ref("Search", "button") }] }), msg.page);
      }, mascot: () => w });
      const c = await cardsOf(w);
      setPermission("plan");
      check(`Auto, search form /${route}: ${extra}`, c.length === want && (want === 0 ? browser.pageInfo().title === "Results" : browser.pageInfo().title === "Search page" && (route !== "psearch" || c[0].includes("POST"))), JSON.stringify([c, browser.pageInfo().title]));
    }
  }

  // Auto on the screen: every click asks, whatever the AI calls it (the first card is the plan, "all" in the stand-in);
  // Return outside a search box asks on top of that; what clicks nothing does not ask
  for (const [what, acts, wantCards] of [
    ["Return after a non-search field asks", [{ do: "click", x: 500, y: 100, what: "Full name" }, { do: "type", text: "x" }, { do: "key", name: "Return" }], 2],
    ["a button the AI calls Next asks", [{ do: "click", x: 500, y: 100, what: "Next" }], 1],
    ["a Submit button asks", [{ do: "click", x: 500, y: 100, what: "Submit" }], 1],
    ["a Share button asks", [{ do: "click", x: 500, y: 100, what: "Share" }], 1],
    ["an Allow button asks", [{ do: "click", x: 500, y: 100, what: "Allow remote access" }], 1],
    ["a click the model only calls “the blue button” asks", [{ do: "click", x: 500, y: 100, what: "the blue button" }], 1],
    ["a click with an innocent name asks", [{ do: "click", x: 500, y: 100, what: "Full name" }], 1],
    ["a scroll does not ask", [{ do: "scroll", x: 500, y: 500, amount: 5 }], 0],
  ]) {
    const { setPermission } = await import("../dist/companion-act.js");
    setPermission("auto");
    const w3 = await standIn("false");
    fakeSent.length = 0;
    registerAct(() => w3);
    await closePageWindow();
    await act("do it on the screen", { request: async () => planVia(JSON.stringify({ say: "x", more: false, actions: acts }), undefined), mascot: () => w3 });
    const cards = await cardsOf(w3);
    setPermission("plan");
    check(`Auto: ${what}`, cards.length === wantCards, JSON.stringify(cards));
    if (wantCards === 1) check("...and denied, nothing reached the screen", fakeSent.length === 0, JSON.stringify(fakeSent));
  }

  // the card shows the real screen where the click would land, not only the AI's name for it: a red square stands at
  // (800, 250) of the fake screenshot, and the AI calls it "Next"
  {
    const { setPermission } = await import("../dist/companion-act.js");
    const { cropAt } = await import("../dist/companion-image.js");
    const { nativeImage } = await import("electron");
    const W = 1366, H = 768, px = Buffer.alloc(W * H * 4, 255);
    for (let y = 182; y < 202; y++) for (let x = 1082; x < 1102; x++) px.writeUInt32LE(0xffff0000, (y * W + x) * 4); // BGRA red
    const data = nativeImage.createFromBitmap(px, { width: W, height: H }).toPNG().toString("base64");
    const redAt = (c) => { // is the pixel under the ring red?
      const n = nativeImage.createFromDataURL(c.src), { width, height } = n.getSize(), b = n.toBitmap();
      const i = (Math.min(height - 1, Math.round((c.y / 100) * height)) * width + Math.min(width - 1, Math.round((c.x / 100) * width))) * 4;
      return b[i] < 60 && b[i + 1] < 60 && b[i + 2] > 200;
    };
    fakeHooks.shot = () => ({ mime: "image/png", data });
    setPermission("auto");
    const w = await standIn("(window.shots = opts.shots, false)");
    await closePageWindow();
    fakeSent.length = 0;
    const r = await act("go on", { request: async () => planVia(JSON.stringify({ say: "x", actions: [{ do: "click", x: 800, y: 250, what: "Next" }] })), mascot: () => w });
    const shots = await w.webContents.executeJavaScript("window.shots"), c = await cardsOf(w);
    setPermission("plan");
    fakeHooks.shot = undefined;
    check("a card for a screen click carries the cut-out, with the ring on what is really there", shots?.length === 1 && redAt(shots[0]) && shots[0].label === "Next" && !c[0].includes("No picture"), JSON.stringify([shots?.length, c]));
    check("...and Deny leaves it unclicked", fakeSent.length === 0 && r.skipped.some((x) => x.includes("not approved")), JSON.stringify(r));
    const corners = [[0, 0], [1000, 1000], [0, 1000], [1000, 0]].map(([x, y]) => cropAt({ data }, x, y));
    check("a click at the edge keeps its ring inside the cut-out", corners.every((k, i) => k && k.x >= 0 && k.x <= 100 && k.y >= 0 && k.y <= 100 && (i === 1 ? k.x > 95 && k.y > 95 : i === 0 ? k.x < 5 && k.y < 5 : true)), JSON.stringify(corners.map((k) => k && [k.x, k.y])));
    check("a screenshot that cannot be read gives no cut-out (the card then says so)", cropAt({ data: "iVBORw0KGgo=" }, 500, 500) === null && cropAt({ data }, NaN, 5) === null);
  }

  // what a click's label says decides whether it needs a card of its own, in every mode
  {
    const { clickRisk, controlCard } = await import("../dist/companion-act.js");
    const { grantKey } = await import("../dist/companion-grants.js");
    const code = (l, seen = false) => clickRisk(l, seen)?.code ?? null;
    const got = (want, seen, ...ls) => ls.filter((l) => code(l, seen) !== want);
    const bad = [...got("hand-over", false, "Share", "Upload file", "Allow", "Accept all", "Grant access", "Pair device", "Install", "Uninstall", "Remove account", "Enable remote access", "Join meeting", "Go live", "Authorise app"),
      ...got("submit-label", false, "Send", "Pay now", "Delete"), ...got("vague-click", false, "", "button", "the blue button", "arrow icon", "OK", "отправить", "送信"),
      ...got(null, false, "Full name", "File menu", "Search box", "Volume", "Bluetooth settings", "Marketshare chart"), ...got(null, true, "", "OK", "送信")];
    check("clicks that share, allow, pair or install ask, and so does a label that says nothing; ordinary ones do not", bad.length === 0, JSON.stringify(bad));
    check("neither can be remembered as always allowed", grantKey({ do: "click" }, "hand-over") === null && grantKey({ do: "launch", id: "a.desktop" }, "hand-over") === null && grantKey({ do: "launch", id: "a.desktop" }, "vague-click") === null);
    const c = (m, os) => controlCard(m, os);
    check("the Control card says what is sent, warns about Auto, and names GNOME's dialog only on Linux",
      ["plan", "auto"].every((m) => c(m, "darwin").includes("whole screen")) && c("auto", "darwin").includes("Auto") && !c("plan", "darwin").includes("Auto") && c("plan", "linux").includes("GNOME") && !c("plan", "darwin").includes("GNOME"));
    const t = Date.now(); clickRisk("a an the blue arrow icon ".repeat(2000) + "x", false);
    check("a very long label is judged at once", Date.now() - t < 200, String(Date.now() - t));
  }

  // a form over two pages in Auto: "Next" asks once your own details are in the form (it may send them) and not
  // otherwise, the second page is planned from a new look, and the final Submit asks (denied here, so nothing is sent)
  for (const mine of [true, false]) {
    const { setPermission } = await import("../dist/companion-act.js");
    setPermission("auto");
    const val = mine ? "{{name.full}}" : "Sam";
    const w4 = await standIn('text.includes("Next")');
    let looks = 0, secondDone = null;
    const r = await act(`fill the form at ${url}wiz1 and submit it`, { request: async (msg) => {
      looks++;
      if (looks === 2) secondDone = msg.done;
      const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
      const acts = looks === 1 ? { more: true, actions: [{ do: "fill", ref: ref("Full name"), value: val }, { do: "click", ref: ref("Next", "button") }, { do: "fill", ref: ref("Nickname"), value: val }] }
        : { more: false, actions: [{ do: "fill", ref: ref("Email"), value: val }, { do: "click", ref: ref("Submit", "button") }] };
      return planVia(JSON.stringify({ say: "x", ...acts }), msg.page);
    }, mascot: () => w4 });
    const cards = await cardsOf(w4);
    setPermission("plan");
    check("what is sent for the second page names the fields done, never the values filled", Array.isArray(secondDone) && secondDone.some((d) => d.startsWith("Filled “Full name")) && !JSON.stringify(secondDone).includes(mine ? "Test Person" : "Sam"), JSON.stringify(secondDone));
    check(`Auto, two-page form with ${mine ? "your details: Next and Submit ask" : "nothing of yours: only Submit asks"}`, looks === 2 && cards.length === (mine ? 2 : 1) && cards.at(-1).includes("Submit") && (!mine || cards[0].includes("Next")) && browser.pageInfo().title === "Wizard 2" && r.done.length === 3, JSON.stringify({ looks, cards, title: browser.pageInfo().title, r }));
  }

  // once your own details are in a page, any button may send them (its script can, without a form): each asks, whatever it
  // is called and also after "Approve all"; with nothing of yours in it, moving on does not ask in Auto
  for (const [mode, name, val, wantAsk] of [["auto", "Back", "{{name.full}}", true], ["auto", "Previous", "{{name.full}}", true], ["auto", "Next", "{{name.full}}", true],
    ["auto", "Carry on", "{{name.full}}", true], ["plan", "Carry on", "{{name.full}}", true], ["auto", "Back", "Sam", false], ["auto", "Carry on", "Sam", false]]) {
    const { setPermission } = await import("../dist/companion-act.js");
    setPermission(mode);
    const w = await standIn("false");
    await act(`fill it in at ${url}script`, { request: async (msg) => {
      const ref = (n, role) => msg.page.fields.find((f) => f.name.includes(n) && (!role || f.role === role))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "fill", ref: ref("Full name"), value: val }, { do: "click", ref: ref(name, "button") }] }), msg.page);
    }, mascot: () => w });
    const c = (await cardsOf(w)).filter((x) => x.startsWith("Click")), title = browser.pageInfo().title;
    setPermission("plan");
    check(`${mode}: “${name}” ${wantAsk ? "asks once your details are in the page, and Deny sends nothing" : "does not ask with nothing of yours in the page"}`,
      wantAsk ? c.length === 1 && title === "Script form" : c.length === 0 && title === "SENT Sam", JSON.stringify([c, title]));
  }

  // Control turned off while GNOME's prompt is still open ends that helper (the prompt goes with it) and returns quickly
  {
    fakeHooks.promptMs = 5000;
    const kills0 = fakeStats.kills;
    const starting = setScreenMode(true);
    await new Promise((r) => setTimeout(r, 100));
    const t = Date.now();
    await setScreenMode(false);
    await starting;
    fakeHooks.promptMs = undefined;
    check("off while the permission prompt is open kills that helper at once", fakeStats.kills === kills0 + 1 && Date.now() - t < 1500 && !screenModeOn(), JSON.stringify([fakeStats, Date.now() - t]));
  }

  // a long value goes in as several chunks: Sleep between them stops the rest; uninterrupted, all of it goes in
  for (const [abortAtChunk, want] of [[true, 2000], [false, 2500]]) {
    const w = await standIn("true");
    fakeHooks.duringHelper = (where) => abortAtChunk && where === "type-chunk" && abortAct();
    const r = await act(`fill my bio at ${url}`, { request: async (msg) => {
      const ref = msg.page.fields.find((f) => f.name.includes("Full name"))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "fill", ref, value: "{{bio}}" }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.duringHelper = undefined;
    const snap = await browser.snapshotPage({ includeOffscreen: true });
    const len = String(await browser.callRef(snap.nodes.find((x) => x.name.includes("Full name")).ref, "function () { return this.value }")).length;
    check(abortAtChunk ? "sleep between text chunks stops the rest" : "an uninterrupted long fill sends every chunk", len === want, JSON.stringify([len, r]));
  }

  // Sleep during the page open: nothing is read from the page or sent to the brain
  {
    const w = await standIn("true");
    fakeHooks.afterOpen = () => abortAct();
    let asked = 0;
    const r = await act(`fill my name at ${url}`, { request: async () => { asked++; return { actions: [] }; }, mascot: () => w });
    fakeHooks.afterOpen = undefined;
    check("sleep during the page open stops the action", asked === 0 && r.skipped.some((x) => x.includes("went to sleep")), JSON.stringify([asked, r]));
  }

  // a click that swaps the form for another with the same labels: the approved refs now point at other fields
  {
    const w = await standIn("true");
    const r = await act(`fill my name at ${url}swap`, { request: async (msg) => {
      const ref = (nm, role) => msg.page.fields.find((f) => f.name.includes(nm) && (!role || f.role === role))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "click", ref: ref("Next", "button") }, { do: "fill", ref: ref("Full name"), value: "{{name.full}}" }] }), msg.page);
    }, mascot: () => w });
    const snap = await browser.snapshotPage({ includeOffscreen: true });
    const name = await browser.callRef(snap.nodes.find((x) => x.name.includes("Full name")).ref, "function () { return this.value }");
    check("a swapped form is not filled with the old plan", name === "" && r.skipped.some((x) => x.includes("page changed")), JSON.stringify([name, r]));
    check("...and the click that did happen is recorded", r.done.length === 1 && r.done[0].includes("Next"), JSON.stringify(r));
  }

  await closePageWindow(); // the scenarios below act on the screen, not on a page

  // Sleep (abortAct) during an approved run: nothing more is done
  {
    fakeSent.length = 0;
    const w = await standIn("true");
    fakeHooks.onSend = () => fakeSent.length === 1 && abortAct(); // during the second effect
    const raw = JSON.stringify({ say: "x", actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "a" },
      { do: "click", x: 400, y: 500, what: "City" }, { do: "type", text: "b" }] });
    const r = await act("fill", { request: async () => planVia(raw), mascot: () => w });
    fakeHooks.onSend = undefined;
    check("sleep stops an approved plan", fakeSent.length === 2 && r.skipped.some((s) => s.includes("went to sleep")), JSON.stringify({ sent: fakeSent.length, r }));
  }

  // Sleep while the screen helper is still starting (and the mascot hiding): nothing is sent afterwards
  {
    fakeSent.length = 0;
    const w = await standIn("true");
    fakeHooks.onStart = () => abortAct(); // the helper is created, then Sleep comes before its first effect
    const raw = JSON.stringify({ say: "x", actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "a" }] });
    const r = await act("fill", { request: async () => planVia(raw), mascot: () => w });
    fakeHooks.onStart = undefined;
    check("sleep during the helper start sends nothing", fakeSent.length === 0 && r.skipped.some((x) => x.includes("went to sleep")), JSON.stringify({ n: fakeSent.length, r }));
  }

  // Control turned off while the AI is still planning, or between two steps: the plan ends and never starts a helper of its own
  for (const at of ["while planning", "between steps"]) {
    await setScreenMode(true);
    fakeSent.length = 0;
    const starts = fakeStats.starts, w = await standIn("true");
    fakeHooks.onSend = () => at === "between steps" && fakeSent.length === 1 && void setScreenMode(false);
    const raw = JSON.stringify({ say: "x", actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "a" }, { do: "click", x: 400, y: 500, what: "City" }, { do: "type", text: "b" }] });
    const r = await act("fill", { request: async () => { if (at === "while planning") await setScreenMode(false); return planVia(raw); }, mascot: () => w });
    fakeHooks.onSend = undefined;
    check(`Control turned off ${at} ends the plan, with no new helper`, !screenModeOn() && fakeStats.starts === starts && fakeSent.length === (at === "between steps" ? 2 : 0) && r.skipped.some((x) => x.includes("Control was turned off")), JSON.stringify({ n: fakeSent.length, starts: fakeStats.starts - starts, r }));
  }

  // Sleep while a browser fill is in flight: that field and the later ones stay empty
  {
    const w = await standIn("true");
    let n = 0;
    fakeHooks.beforePageEffect = () => { if (++n === 2) abortAct(); }; // just before the second fill is applied
    const r = await act(`fill my details at ${url}`, { request: async (msg) => {
      const ref = (name) => msg.page.fields.find((f) => f.name.includes(name))?.ref;
      return planVia(JSON.stringify({ say: "x", actions: [{ do: "fill", ref: ref("Full name"), value: "{{name.full}}" },
        { do: "fill", ref: ref("Country"), value: "{{address.country}}" }, { do: "fill", ref: ref("Date of birth"), value: "{{dob}}" }] }), msg.page);
    }, mascot: () => w });
    fakeHooks.beforePageEffect = undefined;
    const snap = await browser.snapshotPage({ includeOffscreen: true });
    const val = (name) => browser.callRef(snap.nodes.find((x) => x.name.includes(name)).ref, "function () { return this.value }");
    check("sleep during a browser fill stops the later fields", (await val("Full name")) === "Test Person" && (await val("Country")) === "" && (await val("Date of birth")) === "" && r.skipped.some((x) => x.includes("went to sleep")), JSON.stringify(r));
  }

  await closePageWindow(); // the scenarios below act on the screen, not on a page

  // Sleep during the screenshot capture: the image is never handed to the brain
  {
    const w = await standIn("true");
    fakeHooks.onScreenshot = () => abortAct();
    let asked = 0;
    await act("fill the form", { request: async () => { asked++; return { actions: [] }; }, mascot: () => w });
    fakeHooks.onScreenshot = undefined;
    check("sleep during capture sends nothing to the brain", asked === 0, String(asked));
  }

  // Return and typed newlines wait for their own card: not sent before it is answered
  {
    fakeSent.length = 0;
    const sentAt = [];
    fakeHooks.onSend = (m) => sentAt.push([Date.now(), m]);
    const w = await standIn("true", 150); // every step card is answered 150 ms after it appears
    const raw = JSON.stringify({ say: "x", actions: [{ do: "click", x: 400, y: 300, what: "Message" }, { do: "type", text: "hello" },
      { do: "key", name: "Return" }, { do: "click", x: 400, y: 500, what: "Notes" }, { do: "type", text: "a\nb" }] });
    await act("write", { request: async () => planVia(raw), mascot: () => w });
    fakeHooks.onSend = undefined;
    const at = await w.webContents.executeJavaScript("window.cardAt"); // overview, Return card, newline card
    const when = (pred) => sentAt.find(([, m]) => pred(m))?.[0];
    check("Return is sent only after its card was answered", when((m) => m.key === "Return") >= at[1] + 140, JSON.stringify({ at, sent: sentAt.map(([t]) => t) }));
    check("typed newline is sent only after its card was answered", when((m) => m.type === "a\nb") >= at[2] + 140, JSON.stringify({ at, sent: sentAt.map(([t]) => t) }));
  }

  // a Control request made after Sleep cancelled a start waits for it and begins afresh
  {
    fakeStats.starts = fakeStats.closes = 0;
    const first = setScreenMode(true); // GNOME's dialog is still open
    const sleep = setScreenMode(false); // Sleep cancels that start
    const again = setScreenMode(true); // Wake, and Control again, before the first start has settled
    await Promise.all([first, sleep]);
    const r = await again;
    check("Control after Sleep is not swallowed by the cancelled start", r.on && screenModeOn() && fakeStats.starts === 2 && fakeStats.closes === 1, JSON.stringify([r, fakeStats]));
    await setScreenMode(false);
    // on, off, on, off before the first start settles: the last request (off) wins and nothing is left running
    fakeStats.starts = fakeStats.closes = 0;
    const calls = [setScreenMode(true), setScreenMode(false), setScreenMode(true), setScreenMode(false)];
    await Promise.all(calls);
    check("on/off/on/off leaves Control off", !screenModeOn() && fakeStats.starts === fakeStats.closes, JSON.stringify(fakeStats));
  }

  // Control mode: two quick "on" requests share one start; "off" while starting closes the helper
  {
    fakeStats.starts = fakeStats.closes = 0;
    const [a, b] = await Promise.all([setScreenMode(true), setScreenMode(true)]);
    check("two quick Control starts make one helper", a.on && b.on && fakeStats.starts === 1 && screenModeOn(), JSON.stringify(fakeStats));
    await setScreenMode(false);
    check("off closes it", !screenModeOn() && fakeStats.closes === 1, JSON.stringify(fakeStats));
    fakeStats.starts = fakeStats.closes = 0;
    const p = setScreenMode(true);
    const q = setScreenMode(false);
    await Promise.all([p, q]);
    check("off while starting leaves no helper running", !screenModeOn() && fakeStats.starts === 1 && fakeStats.closes === 1, JSON.stringify(fakeStats));
  }

  // remembered permissions: the same routine launch asked three times offers "Always allow"; once chosen, no card.
  // The hard floor (Return that may send, a Send click) asks whatever is remembered.
  {
    const { setPermission, fakeLaunched } = await import("../dist/companion-act.js");
    const grants = await import("../dist/companion-grants.js");
    setPermission("plan");
    const apps = [{ id: APP_ID, name: "Spotify", generic: "Music Player" }];
    const planOf = (actions, extra = {}) => { let looks = 0; return async () => looks++ ? { say: "", skipped: [], actions: [] } : JSON.parse(execFileSync("python3", ["-I", "-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(join(here, "..", "..", "pii"))}); import brain
d = json.load(sys.stdin); print(json.dumps(brain.check_plan(d["raw"], d["store"], None, d["apps"])))`], { input: JSON.stringify({ raw: JSON.stringify({ say: "", more: false, actions, ...extra }), store: STORE, apps }) })); }; // a launch asks for a second look: that one has nothing left to do
    const run1 = async (req, actions) => {
      const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
      await w.loadURL("data:text/html," + encodeURIComponent(`<script>window.cards = []; window.offers = [];
        window.companion.onActCard((id, text, opts) => id && (window.cards.push(text), window.offers.push(opts.offer || ""), setTimeout(() => window.companion.actDecide(id, opts.offer ? "always" : true), 20)));</script>`));
      registerAct(() => w);
      await closePageWindow();
      await act(req, { request: planOf(actions), mascot: () => w });
      return { cards: await w.webContents.executeJavaScript("window.cards"), offers: await w.webContents.executeJavaScript("window.offers") };
    };
    const launch = [{ do: "launch", app: "spotify" }];
    const a = await run1("open spotify", launch), b = await run1("open spotify", launch), c = await run1("open spotify", launch);
    check("launch: asked the first two times, no offer yet", a.cards.length === 1 && !a.offers[0] && b.cards.length === 1 && !b.offers[0], JSON.stringify([a, b]));
    check("launch: the third card offers Always allow, and choosing it is remembered", c.cards.length === 1 && Boolean(c.offers[0]) && grants.isAllowed(`launch:${APP_ID}`), JSON.stringify([c, grants.listGrants()]));
    fakeLaunched.length = 0;
    const d = await run1("open spotify", launch);
    check("launch: remembered, so no card, and it still opened", d.cards.length === 0 && fakeLaunched.join() === APP_ID, JSON.stringify([d, fakeLaunched]));
    grants.revoke(`launch:${APP_ID}`);
    const e = await run1("open spotify", launch);
    check("launch: revoked, so it asks again", e.cards.length === 1, JSON.stringify(e));
    // the floor: Return after typing in a message box, with return-unknown remembered, still asks
    grants.allow("return-unknown");
    const send = [{ do: "click", x: 10, y: 10, what: "Message" }, { do: "type", text: "hi" }, { do: "key", name: "Return" }];
    const f = await run1("reply hi to sam", send);
    check("hard floor: Return that may send still asks when return-unknown is remembered", f.cards.some((t) => /Return/.test(t)), JSON.stringify(f));
    grants.revoke("return-unknown");

    // the work log: every look, plan and step is reported as it happens; an answer-only plan returns its answer
    {
      const w9 = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
      await w9.loadURL("data:text/html," + encodeURIComponent(`<script>window.companion.onActCard((id, t, o) => id && window.companion.actDecide(id, o.overview ? "all" : true));</script>`));
      registerAct(() => w9);
      await closePageWindow();
      const ev1 = [];
      const r1 = await act("summarize the screen", { request: planOf([], { say: "Here it is.", answer: "# Notes\n- a" }), mascot: () => w9, progress: (e) => ev1.push(e) });
      check("answer-only plan: the full answer comes back with no steps", r1.answer === "# Notes\n- a" && r1.done.length === 0 && r1.say === "Here it is.", JSON.stringify(r1));
      check("progress: the look and the plan are reported, in order", ev1.map((e) => e.id + ":" + e.state).join() === "look0:run,look0:ok,plan0:run,plan0:ok", JSON.stringify(ev1));
      const ev2 = [];
      await act("type hello", { request: planOf([{ do: "type", text: "hello" }]), mascot: () => w9, progress: (e) => ev2.push(e) });
      const step = ev2.filter((e) => e.id === "s0-0");
      check("progress: a step that could not run is shown as failed with the reason", step.length === 2 && step[0].state === "run" && step[1].state === "fail" && /clicked first/.test(step[1].text), JSON.stringify(step));
    }
    setPermission("plan");

    // ---- instant commands and the "screen did not change" stop (control mode on) ----
    {
      const w = await standIn("true");
      await closePageWindow();
      const on = await setScreenMode(true);
      check("control mode starts (fake portal)", on.on === true, JSON.stringify(on));
      let asked = 0, shots = 0;
      fakeHooks.onScreenshot = () => shots++;
      const noModel = async () => { asked++; return { actions: [] }; };
      const sentKinds = () => fakeSent.map((m) => JSON.stringify(m));
      fakeSent.length = 0;
      const r1 = await act("scroll down", { request: noModel, mascot: () => w });
      check("instant: 'scroll down' scrolls without a screenshot or a model call", asked === 0 && shots === 0 && sentKinds().join() === JSON.stringify({ scroll: [500, 500, 5] }) && r1.done.length === 0, JSON.stringify({ asked, shots, sent: sentKinds(), r1 }));
      check("instant: a plain scroll needs no card in Approve-the-plan mode", (await cardsOf(w)).length === 0, JSON.stringify(await cardsOf(w)));
      fakeSent.length = 0;
      await act("again", { request: noModel, mascot: () => w });
      check("instant: 'again' repeats the last scroll", sentKinds().join() === JSON.stringify({ scroll: [500, 500, 5] }) && asked === 0, JSON.stringify(sentKinds()));
      fakeSent.length = 0;
      const r2 = await act("next tab", { request: noModel, mascot: () => w });
      check("instant: 'next tab' is a shortcut and types no text", sentKinds().join() === JSON.stringify({ chord: ["ctrl", "Tab"] }) && asked === 0 && r2.done.length === 1 && r2.done[0].includes("ctrl+Tab"), JSON.stringify({ sent: sentKinds(), r2 }));
      fakeSent.length = 0;
      await act("scroll down 40", { request: noModel, mascot: () => w });
      check("instant: a long scroll is split for the helper, still with no card", sentKinds().join() === [15, 15, 10].map((n) => JSON.stringify({ scroll: [500, 500, n] })).join() && (await cardsOf(w)).length === 0, JSON.stringify(sentKinds()));
      fakeSent.length = 0;
      await act("scroll down and click submit", { request: noModel, mascot: () => w });
      check("a sentence is not instant: it goes to the model (and a screenshot)", asked === 1 && shots === 1 && fakeSent.length === 0, JSON.stringify({ asked, shots }));
      // the orange pointer: shown at the click and scroll positions, never for keys, and off when turned off in Settings
      {
        const { fakePointer } = await import("../dist/companion-pointer.js");
        const { setPointerEnabled } = await import("../dist/companion-pointer.js");
        fakePointer.length = 0;
        await act("scroll down", { request: noModel, mascot: () => w });
        await act("next tab", { request: noModel, mascot: () => w });
        check("pointer: a scroll shows the ring at the middle, a shortcut shows none", JSON.stringify(fakePointer) === JSON.stringify([{ kind: "scroll", x: 500, y: 500 }]), JSON.stringify(fakePointer));
        fakePointer.length = 0;
        await act("fill the form", { request: async () => planVia(JSON.stringify({ more: false, actions: [{ do: "click", x: 400, y: 300, what: "Email" }, { do: "type", text: "hi" }] })), mascot: () => w });
        check("pointer: a click shows the ring where it clicks", JSON.stringify(fakePointer) === JSON.stringify([{ kind: "click", x: 400, y: 300 }]), JSON.stringify(fakePointer));
        setPointerEnabled(false);
        fakePointer.length = 0; fakeSent.length = 0;
        await act("scroll down", { request: noModel, mascot: () => w });
        check("pointer off: nothing is shown and the scroll still happens", fakePointer.length === 0 && fakeSent.length === 1, JSON.stringify({ fakePointer, n: fakeSent.length }));
        setPointerEnabled(true);
      }
      // "Ask for each step" still shows a card for an instant command
      setPermission("manual");
      const wm = await standIn("true");
      fakeSent.length = 0;
      await act("zoom in", { request: noModel, mascot: () => wm });
      const cm = await cardsOf(wm);
      check("instant in manual mode: one card, then it runs", cm.length === 1 && cm[0].includes("Press") && fakeSent.length === 1, JSON.stringify({ cm, sent: sentKinds() }));
      setPermission("plan");
      // not in control mode: no instant path, the model decides as before
      await setScreenMode(false);
      fakeSent.length = 0; asked = 0; shots = 0;
      await act("scroll down", { request: noModel, mascot: () => w });
      check("without control mode there is no instant path", asked === 1 && fakeSent.length === 0, JSON.stringify({ asked, sent: sentKinds() }));
      await setScreenMode(true);

      // the screen did not change after the last step: stop, do not ask the model again
      const png = (rgb) => { const b = Buffer.alloc(64 * 40 * 4); for (let i = 0; i < b.length; i += 4) { b[i] = rgb[2]; b[i + 1] = rgb[1]; b[i + 2] = rgb[0]; b[i + 3] = 255; } return nativeImage.createFromBitmap(b, { width: 64, height: 40 }).toPNG().toString("base64"); };
      const same = png([200, 200, 200]), other = png([20, 30, 40]);
      let looks = 0, modelCalls = 0;
      const plan = { more: true, actions: [{ do: "scroll", x: 500, y: 500, amount: 3 }] };
      fakeHooks.shot = () => ({ mime: "image/png", data: same });
      const r3 = await act("read the whole page", { request: async () => (modelCalls++, planVia(JSON.stringify(plan))), mascot: () => w });
      check("unchanged screen: the model is asked once, not again", modelCalls === 1 && r3.skipped.some((x) => x.includes("did not change")), JSON.stringify({ modelCalls, r3 }));
      modelCalls = 0;
      fakeHooks.shot = () => ({ mime: "image/png", data: ++looks % 2 ? same : other });
      const r4 = await act("read the whole page", { request: async () => (modelCalls++, planVia(JSON.stringify(modelCalls < 2 ? plan : { more: false, actions: [] }))), mascot: () => w });
      check("a changed screen carries on to the next look", modelCalls === 2 && !r4.skipped.some((x) => x.includes("did not change")), JSON.stringify({ modelCalls, r4 }));
      fakeHooks.shot = undefined; fakeHooks.onScreenshot = undefined;
      await setScreenMode(false);
    }
    setPermission("plan");
  }
  server.close();
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (e) {
    check("ran without throwing", false, e.stack);
  }
  check("the test never has more than 16 windows open at once (it was 52)", peak <= 16, String(peak));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
