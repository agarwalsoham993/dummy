// "Do it" (after mascot.js, whose globals it uses): plan a form fill or screen action, then one approval card
// per step. The main process decides what runs; this page only answers the card it was shown.
const actBox = document.getElementById("act");
const actText = document.getElementById("act-text");
let actId = null;
let actShownAt = 0;

const actAll = document.getElementById("act-all");
const actYes = document.getElementById("act-yes");
const actNo = document.getElementById("act-no");
const actAlways = document.getElementById("act-always");
const actLabel = document.getElementById("act-label");
// the overview card shows the whole plan: Approve all / Step by step / Cancel; a step card: Approve / Deny
window.companion.onActCard((id, text, opts) => {
  actId = id;
  actBox.hidden = !id;
  if (!id) return;
  actAll.hidden = !opts.overview;
  actAlways.hidden = !opts.offer;
  if (opts.offer) actAlways.title = "Stop asking for " + opts.offer + ". Remove it any time in Setup";
  actBox.classList.toggle("overview", Boolean(opts.overview));
  actLabel.textContent = `${window.__name ?? "Dom"} ${opts.overview ? "plans to:" : "wants to:"}`;
  actYes.textContent = opts.overview ? "Step by step" : "Approve";
  actYes.classList.toggle("accent", !opts.overview);
  actNo.textContent = opts.overview ? "Cancel" : "Deny (stop)";
  if (form.hidden) setOpen(true);
  bubble.hidden = true; // room for the card
  actText.textContent = text; // textContent: model text is never run as HTML
  // where the clicks would land, cut out of the real screenshot (shown here only, not sent anywhere)
  document.getElementById("act-shots").replaceChildren(...(opts.shots ?? []).map((s) => {
    const fig = document.createElement("figure"), pic = document.createElement("div"), ring = document.createElement("i");
    const img = Object.assign(document.createElement("img"), { src: s.src, alt: `Your screen where Dom would click “${s.label}”` });
    ring.style.left = s.x + "%"; ring.style.top = s.y + "%";
    pic.append(img, ring);
    fig.append(pic, Object.assign(document.createElement("figcaption"), { textContent: s.label }));
    return fig;
  }));
  actShownAt = Date.now();
  actYes.disabled = actAll.disabled = true; // visibly off for the first 0.6 s, so it is clear why a click does nothing
  setTimeout(() => {
    actYes.disabled = actAll.disabled = false;
    const firstEnabled = actBox.querySelector("button:not(:disabled):not([hidden])");
    if (firstEnabled && !actBox.hidden) firstEnabled.focus();
  }, 600);
  Mascot.set(art, "listen");
});

function decide(yes) { // true, false, "all" or "always"
  if (!actId) return;
  // a stray double-click must not approve the next card; Deny and Cancel always work at once
  if (yes !== false && Date.now() - actShownAt < 600) return;
  window.companion.actDecide(actId, yes);
  actId = null;
  actBox.hidden = true;
  if (yes) thinking("Working");
  Mascot.set(art, "work");
}
document.getElementById("act-yes").addEventListener("click", () => decide(true));
document.getElementById("act-no").addEventListener("click", () => decide(false));
actAll.addEventListener("click", () => decide("all"));
actAlways.addEventListener("click", () => decide("always"));

// Control screen mode sends every request here (mascot.js); a web address in it uses Dom's own browser
// the work log: every look, plan and step as it happens, kept under the answer (open when something failed)
const ICON = { run: "⏳", ok: "✓", fail: "✕", info: "•" };
let work = null;
function workStart() {
  work = document.createElement("details");
  work.className = "work";
  work.open = true;
  work.append(Object.assign(document.createElement("summary"), { textContent: "What I'm doing" }), document.createElement("ul"));
  bubble.append(work);
}
window.companion.onActProgress((e) => {
  if (!work) return;
  if (!bubble.contains(work)) bubble.append(work);
  const list = work.querySelector("ul");
  let li = list.querySelector(`li[data-id="${CSS.escape(String(e.id))}"]`);
  if (!li) { li = document.createElement("li"); li.dataset.id = e.id; list.append(li); }
  li.className = e.state;
  li.textContent = `${ICON[e.state] ?? "•"} ${e.text}`; // textContent: model text is never run as HTML
  scrollDown();
});
// `log` is the log of the operation that is ending: a batch and a request can overlap, so the shared `work` is not trusted here
function workEnd(failed, log = work) {
  if (!log) return;
  const n = log.querySelectorAll("li").length, bad = log.querySelectorAll("li.fail").length;
  log.querySelector("summary").textContent = bad ? `What I did (${bad} failed of ${n})` : `What I did (${n} step${n === 1 ? "" : "s"})`;
  log.querySelectorAll("li.run").forEach((li) => { li.className = "info"; li.textContent = li.textContent.replace(ICON.run, ICON.info); });
  log.open = failed || bad > 0;
  if (!bubble.contains(log)) bubble.append(log);
  if (work === log) work = null;
}

// "/batch": go through a folder of files (summaries, flashcards or deadlines). Progress is the work log; Stop saves the place.
async function doBatch(action) {
  input.value = "";
  if (action === "stop") { const r = await window.companion.batch("stop"); return say(r.error ?? "Stopping after the current file. Run /batch again to continue.", r.error ? "error" : undefined); }
  if (busy) return;
  touch(); archive(); addUser("/batch");
  thinking("Choose the folders");
  workStart();
  const stop = Object.assign(document.createElement("button"), { type: "button", textContent: "Stop", className: "batch-stop" });
  stop.setAttribute("aria-label", "Stop the folder run; it can be continued later");
  stop.addEventListener("click", () => window.companion.batch("stop"));
  work.append(stop);
  const log = work;
  const r = await window.companion.batch("start");
  stop.remove();
  if (r.error && !r.folder) { say(r.error, "error"); bubble.append(log); workEnd(true, log); return; }
  const n = (k) => r[k] ?? 0;
  say(`${n("done")} done, ${n("failed")} failed, ${n("skipped")} skipped, ${n("left")} left.` + (r.paused ? " " + r.paused : r.stopped ? " Stopped: run /batch again to continue where it left off." : "") + (r.folder ? `\n\nResults are in ${r.folder}` : "") + (r.note ? `\n\n${r.note}` : ""), n("failed") ? "error" : undefined);
  bubble.append(log); workEnd(n("failed") > 0 || !!r.paused, log);
}

async function doIt() {
  if (busy) return;
  const text = expandPastes(input.value.trim());
  if (!text) return;
  touch();
  archive();
  addUser(text);
  input.value = ""; pastes.length = 0;
  setBusy(true);
  Mascot.set(art, "work");
  showFiles([]);
  actions.hidden = true;
  thinking("Working");
  workStart();
  const log = work;
  const r = await window.companion.act(text);
  setBusy(false);
  actBox.hidden = true;
  if (r.error) {
    if (!input.value) input.value = text; // easy to retry
    Mascot.set(art, "sad");
    say(r.error, "error");
    bubble.append(log);
    workEnd(true, log);
    setTimeout(() => art.dataset.state === "sad" && rest(), 4000);
    return;
  }
  currentChat = r.chat ?? currentChat;
  draft = false;
  const lines = [r.answer || r.say, r.done.length ? "**Done**\n- " + r.done.join("\n- ") : "",
    r.skipped.length ? "**Not done**\n- " + r.skipped.join("\n- ") : ""].filter(Boolean);
  speak(lines.length ? lines.join("\n\n") : "I did not do anything: the AI planned no steps. Try saying what you want in other words, or look at the steps above.");
  bubble.append(log);
  workEnd(false, log);
  showFiles(r.files ?? []);
  actions.hidden = false; // copy, read aloud and the feedback buttons, as after any answer
  speakBtn.textContent = "Read aloud";
}
