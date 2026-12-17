const $ = (id) => document.getElementById(id);
const result = $("result");
let saved = {};
let lastNote = "";
let keys = [];
let order = [];
let editing = null;
let loadedKeyId = null;
let loadedModels = [];

function backend() {
  return document.querySelector('input[name="backend"]:checked')?.value ?? "agy";
}

function badge(id, text, ok) {
  const el = $(id);
  el.textContent = text;
  el.className = ok ? "ok" : "bad";
}

function elt(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null) continue;
      if (k === "className" || k === "textContent" || k === "disabled" || k === "hidden" || k === "value") node[k] = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (child != null) node.append(child);
  }
  return node;
}

function keyNameById(id) {
  return keys.find((k) => k.id === id)?.name ?? id ?? "Unknown key";
}

function updateGeminiVisibility() {
  const show = backend() === "gemini-api" || backend() === "multi" || keys.length > 0;
  $("gemini-keys-box").hidden = !show;
  $("model-order-box").hidden = !show;
}

function syncDisabled() {
  const hasModels = loadedModels.length > 0;
  $("model-select").disabled = !hasModels;
  $("add-model").disabled = !hasModels || !$("model-select").value;
  const rows = $("model-order-list").children;
  for (let i = 0; i < rows.length; i++) {
    const up = rows[i].querySelector('button[data-dir="up"]');
    const down = rows[i].querySelector('button[data-dir="down"]');
    if (up) up.disabled = i === 0;
    if (down) down.disabled = i === rows.length - 1;
  }
}

function showKeyBox() {
  const b = backend();
  $("providers-box").hidden = b !== "multi";
  $("usage-box").hidden = b !== "multi";
  if (b === "multi") renderProviders();
  $("key-box").hidden = b !== "claude";
  $("model-row").hidden = b === "gemini-api";
  $("model").hidden = b === "gemini-api";
  $("key-label").textContent = "Claude Code token";
  $("key-state").textContent = b === "claude"
    ? (saved.claude ? "A key is saved (encrypted with your system keyring). Paste a new one to replace it." : "Nothing saved yet.")
    : "";
  $("key").value = "";
  updateGeminiVisibility();
}

function say(text, bad) {
  result.textContent = text; // textContent: errors and answers are shown as text only
  result.className = bad ? "bad" : "";
}

async function runKeyOp(op, a, b) {
  setBusy(true);
  try {
    const r = await window.setup.keys(op, a, b);
    if (!r || r.error) {
      say(r?.error ?? "Key operation failed.", true);
      return null;
    }
    keys = Array.isArray(r.keys) ? r.keys : [];
    saved["gemini-api"] = keys.length > 0;
    badge("st-gemini-api", keys.length ? "key saved" : "needs a key", keys.length > 0);
    const keyIds = new Set(keys.map((k) => k.id));
    order = order.filter((item) => keyIds.has(item.keyId));
    if (loadedKeyId && !keyIds.has(loadedKeyId)) {
      loadedKeyId = null;
      loadedModels = [];
    }
    return r;
  } catch (err) {
    say(err?.message || "Key operation failed.", true);
    return null;
  } finally {
    setBusy(false);
  }
}

function buildInlineEdit(k) {
  const isRename = editing.mode === "rename";
  const input = elt("input", {
    type: isRename ? "text" : "password",
    autocomplete: "off",
    spellcheck: isRename ? null : "false",
    value: isRename ? k.name : "",
    placeholder: isRename ? "Key name" : "Paste new API key",
    "aria-label": (isRename ? "New name for " : "New API key for ") + k.name,
  });
  const submit = async () => {
    const raw = input.value;
    if (!isRename) input.value = "";
    const trimmed = raw.trim();
    if (!trimmed) {
      say(isRename ? "Enter a key name." : "Paste the new API key.", true);
      return;
    }
    const r = await runKeyOp(isRename ? "rename" : "update", k.id, trimmed);
    if (r) {
      editing = null;
      say("");
    }
    renderGemini();
  };
  const cancel = () => {
    input.value = "";
    editing = null;
    renderGemini();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  });
  const saveBtn = elt("button", { type: "button", textContent: "Save", onClick: submit });
  const cancelBtn = elt("button", { type: "button", textContent: "Cancel", onClick: cancel });
  queueMicrotask(() => input.focus());
  return elt("div", { className: "key-inline" }, input, saveBtn, cancelBtn);
}

function renderKeys() {
  const list = $("keys-list");
  list.replaceChildren();
  $("keys-empty").hidden = keys.length > 0;
  for (const k of keys) {
    const renameBtn = elt("button", {
      type: "button",
      textContent: "Rename",
      onClick: () => {
        editing = editing?.id === k.id && editing.mode === "rename" ? null : { id: k.id, mode: "rename" };
        renderKeys();
      },
    });
    const updateBtn = elt("button", {
      type: "button",
      textContent: "Update key",
      onClick: () => {
        editing = editing?.id === k.id && editing.mode === "update" ? null : { id: k.id, mode: "update" };
        renderKeys();
      },
    });
    const removeBtn = elt("button", {
      type: "button",
      textContent: "Remove",
      onClick: async () => {
        if (!confirm(`Remove key "${k.name}"?`)) return;
        const r = await runKeyOp("remove", k.id);
        if (r) {
          if (editing?.id === k.id) editing = null;
          say("");
        }
        renderGemini();
      },
    });
    const loadBtn = elt("button", {
      type: "button",
      textContent: "Load models",
      onClick: async () => {
        const r = await runKeyOp("models", k.id);
        if (r) {
          loadedKeyId = k.id;
          loadedModels = Array.isArray(r.models) ? r.models : [];
          if (loadedModels.length === 0) say("No chat models found for this key.", true);
          else say("");
        }
        renderGemini();
      },
    });
    const head = elt(
      "div",
      { className: "key-head" },
      elt("span", { className: "key-name", textContent: k.name }),
      elt("span", { className: "key-last4", textContent: "\u2022\u2022\u2022\u2022" + (k.last4 ?? "") }),
      renameBtn,
      updateBtn,
      removeBtn,
      loadBtn
    );
    const row = elt("div", { className: "key-row" }, head, editing?.id === k.id ? buildInlineEdit(k) : null);
    list.append(row);
  }
}

function moveOrder(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= order.length) return;
  const [item] = order.splice(index, 1);
  order.splice(next, 0, item);
  const focusDir = delta < 0 ? (next === 0 ? "down" : "up") : (next === order.length - 1 ? "up" : "down");
  renderOrder({ index: next, dir: focusDir });
}

function renderOrder(focusTarget) {
  const list = $("model-order-list");
  list.replaceChildren();
  $("order-empty").hidden = !(keys.length > 0 && order.length === 0);

  order.forEach((item, idx) => {
    const keyName = keyNameById(item.keyId);
    const upBtn = elt("button", {
      type: "button",
      textContent: "Up",
      "data-dir": "up",
      "aria-label": `Move ${item.model} (${keyName}) up`,
      disabled: idx === 0,
      onClick: () => moveOrder(idx, -1),
    });
    const downBtn = elt("button", {
      type: "button",
      textContent: "Down",
      "data-dir": "down",
      "aria-label": `Move ${item.model} (${keyName}) down`,
      disabled: idx === order.length - 1,
      onClick: () => moveOrder(idx, 1),
    });
    const removeBtn = elt("button", {
      type: "button",
      textContent: "Remove",
      "data-dir": "remove",
      "aria-label": `Remove ${item.model} (${keyName}) from order`,
      onClick: () => {
        order.splice(idx, 1);
        const nextFocus = order.length > 0 ? { index: Math.min(idx, order.length - 1), dir: "remove" } : null;
        renderOrder(nextFocus);
      },
    });
    const row = elt(
      "div",
      { className: "order-row" },
      elt("span", { className: "order-model", textContent: item.model }),
      elt("span", { className: "order-key", textContent: keyName }),
      upBtn,
      downBtn,
      removeBtn
    );
    list.append(elt("li", null, row));
  });

  const select = $("model-select");
  const prev = select.value;
  select.replaceChildren();
  if (loadedKeyId && loadedModels.length > 0) {
    for (const m of loadedModels) {
      const text = m.label && m.label !== m.name ? `${m.label} (${m.name})` : (m.label || m.name);
      select.append(elt("option", { value: m.name, textContent: text }));
    }
    if (loadedModels.some((m) => m.name === prev)) select.value = prev;
    $("model-select-key").textContent = "Key: " + keyNameById(loadedKeyId);
  } else {
    select.append(elt("option", { value: "", textContent: "Load models from a key first\u2026" }));
    $("model-select-key").textContent = "";
  }
  syncDisabled();

  if (focusTarget && list.children[focusTarget.index]) {
    const btn = list.children[focusTarget.index].querySelector(`button[data-dir="${focusTarget.dir}"]`);
    if (btn && !btn.disabled) btn.focus();
  }
}

function renderGemini(focusTarget) {
  updateGeminiVisibility();
  renderKeys();
  renderOrder(focusTarget);
}

function collect() {
  return {
    backend: backend(),
    providers: providerList.map(({ id, enabled, model, capDay, capMonth }) => ({ id, enabled, model, capDay, capMonth })),
    model: $("model").value,
    models: order.map(({ keyId, model }) => ({ keyId, model })),
    textSize: document.querySelector('input[name="textSize"]:checked')?.value ?? "normal",
    dailyLimit: Number($("dailyLimit").value) || 0,
    batterySaver: $("batterySaver").checked,
    wake: $("wake").checked,
    wakeStrict: $("wakeStrict").checked,
    voiceAuto: $("voiceAuto").checked,
    wakeNames: $("wakeNames").value,
    name: $("name").value,
    vault: $("vault").value,
    useNotes: $("useNotes").checked,
    reactClaude: $("reactClaude").checked,
    roam: $("roam").checked,
    pointer: $("pointer").checked,
    water: $("water").checked,
    activity: document.querySelector('input[name="activity"]:checked')?.value ?? "normal",
    chatDays: Number($("chatDays").value),
    autostart: $("autostart").checked,
  };
}

async function save() {
  const r = await window.setup.save(collect(), $("key").value);
  if (r?.error) return say(r.error, true), false;
  lastNote = r?.note ?? "";
  const b = backend();
  if (b !== "gemini-api" && $("key").value.trim()) saved[b] = true;
  showKeyBox();
  return true;
}

// everything is off until the stored settings have loaded: saving the page's initial values would overwrite them
let listenInstalled = false;
const setBusy = (off) => {
  document.querySelectorAll("input, select, button").forEach((el) => (el.disabled = off));
  if (!off) {
    syncDisabled();
    $("wake").disabled = !listenInstalled; // without the local listener the switch stays unavailable
  }
};

async function load() {
  setBusy(true);
  const data = await window.setup.get().catch(() => null);
  if (!data) { // stay disabled: saving now would overwrite the stored settings with the page's defaults
    say("Could not load the settings. Close this window and open Settings again.", true);
    return false;
  }
  const { settings, status } = data;
  saved = data.saved ?? {};
  if (data.features) { // only what works on this system is shown
    const f = data.features;
    for (const [cls, on] of [["cli-only", f.agyBackend], ["wake-only", f.wakeWord], ["gnome-only", f.gnomeShortcuts]])
      document.querySelectorAll("." + cls).forEach((n) => (n.hidden = !on));
    document.querySelectorAll(".other-os").forEach((n) => (n.hidden = Boolean(f.gnomeShortcuts)));
    $("os-shortcuts").textContent = data.shortcuts ?? "";
    $("os-missing").textContent = f.screenControl && f.wakeWord ? "" : "Control screen and the wake word are not available on this system yet.";
    if (!f.agyBackend && ["agy", "claude"].includes(data.settings.backend)) data.settings.backend = "gemini-api";
  }
  keys = Array.isArray(data.keys) ? data.keys : [];
  providerKeys = data.providerKeys ?? {};
  noCli = Boolean(data.features && !data.features.agyBackend);
  ollamaInfo = status.ollama ?? null;
  providerList = fullProviderList(settings.providers);
  order = Array.isArray(settings.models) ? settings.models.map((m) => ({ keyId: m.keyId, model: m.model })) : [];
  if (data.firstRun) $("intro").textContent = "Welcome. Choose what answers your questions and what it may use, then Save. You can change this later from the tray icon (Setup…).";
  document.querySelector(`input[name="backend"][value="${settings.backend}"]`).checked = true;
  (document.querySelector(`input[name="textSize"][value="${settings.textSize}"]`) ?? document.querySelector('input[name="textSize"][value="normal"]')).checked = true;
  $("model").value = settings.model;
  $("dailyLimit").value = settings.dailyLimit ? String(settings.dailyLimit) : "";
  $("batterySaver").checked = settings.batterySaver !== false;
  $("wake").checked = Boolean(settings.wake);
  $("wakeStrict").checked = settings.wakeStrict !== false;
  $("voiceAuto").checked = settings.voiceAuto === true;
  $("wakeNames").value = settings.wakeNames ?? "";
  $("name").value = settings.name ?? "Dom";
  listenInstalled = Boolean(data.listen?.installed);
  $("wake").disabled = !listenInstalled;
  $("wake-state").textContent = !data.listen?.installed
    ? "Needs the local listener (a small speech model, about 48 MB). Install it once with: sh electron/scripts/install-listener.sh"
    : ({ listening: "Listening for the name.", paused: "Listening (paused while you talk).", starting: "Starting…", error: "Could not start: check the microphone.", off: "Off.", missing: "Not installed." })[data.listen.state] ?? "";
  $("vault").value = settings.vault;
  $("useNotes").checked = settings.useNotes;
  $("reactClaude").checked = settings.reactClaude;
  $("roam").checked = settings.roam;
  $("pointer").checked = settings.pointer !== false;
  $("water").checked = settings.water;
  $("autostart").checked = !!data.autostart;
  $("chatDays").value = String(settings.chatDays);
  const act = document.querySelector(`input[name="activity"][value="${settings.activity}"]`) ?? document.querySelector('input[name="activity"][value="normal"]');
  act.checked = true;
  $("path-chats").textContent = data.paths?.chats ?? "";
  $("path-logs").textContent = data.paths?.logs ?? "";
  if (status.error) say("Could not check the backends: " + status.error, true);
  else {
    badge("st-agy", !status.agy.installed ? "not installed" : status.agy.signed_in ? "ready" : "not signed in: run agy once", status.agy.installed && status.agy.signed_in);
    badge("st-claude", status.claude.installed ? (saved.claude ? "token saved" : "needs a token") : "not installed", status.claude.installed && saved.claude);
    const hasGemini = Boolean(saved["gemini-api"] || keys.length > 0);
    badge("st-gemini-api", hasGemini ? "key saved" : "needs a key", hasGemini);
    $("vault-state").textContent = !status.vault_exists ? "This folder does not exist." :
      status.details_file ? "Found your details file in Confidential/Severity1/ (used only on this computer, to hide and fill in details)." :
      "No details file found: with notes on, nothing can be hidden, so nothing will be sent.";
  }
  showKeyBox();
  renderGemini();
}

async function addNewKey() {
  const nameInput = $("new-key-name");
  const secretInput = $("new-key-value");
  const name = nameInput.value.trim();
  const keyText = secretInput.value;
  secretInput.value = "";
  if (!name || !keyText.trim()) return say("Enter both a key name and an API key.", true);
  const r = await runKeyOp("add", name, keyText.trim());
  if (r) {
    nameInput.value = "";
    say("");
  }
  renderGemini();
}

$("add-key").addEventListener("click", addNewKey);
$("new-key-value").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addNewKey();
  }
});
$("add-model").addEventListener("click", () => {
  const model = $("model-select").value;
  if (!loadedKeyId || !model) return;
  if (order.some((item) => item.keyId === loadedKeyId && item.model === model)) {
    return say("That key and model is already in the list.", true);
  }
  order.push({ keyId: loadedKeyId, model });
  say("");
  renderOrder();
});
$("model-select").addEventListener("change", syncDisabled);
document.querySelectorAll('input[name="backend"]').forEach((r) => r.addEventListener("change", showKeyBox));
$("browse").addEventListener("click", async () => {
  const dir = await window.setup.browse();
  if (dir) $("vault").value = dir;
});
$("save").addEventListener("click", async () => {
  if (await save()) say("Saved. You can close this window." + (lastNote ? " " + lastNote : ""));
});
$("test").addEventListener("click", async () => {
  if (!(await save())) return;
  say("Testing… (the first answer may take ~10-20 s while the model starts)");
  const r = await window.setup.test();
  if (!r || r.error) return say("Test failed: " + (r?.error ?? "no reply"), true);
  say(`Works: answered in ${r.seconds.toFixed(1)} s.`);
});
document.querySelectorAll("button[data-action]").forEach((btn) => btn.addEventListener("click", async () => {
  const r = await window.setup.action(btn.dataset.action);
  if (!r || r.error) return say(r?.error ?? "No reply.", true);
  say(r.message ?? "Done.");
}));
load().then((ok) => ok !== false && setBusy(false));

// The name test: the listener runs for up to 10 seconds with the name(s) as typed (nothing is saved)
$("calibrate").addEventListener("click", async () => {
  const state = $("calibrate-state"), btn = $("calibrate");
  btn.disabled = true;
  state.textContent = "Listening for 10 seconds: say the name now…";
  let r;
  try { r = await window.setup.calibrate(`${$("name").value}, ${$("wakeNames").value}`); } catch { r = { error: "Could not run the test." }; }
  btn.disabled = false;
  state.textContent = r?.error ?? (r?.heard ? `Heard “${r.heard}”. That works.` : "Did not hear it. Speak a little louder or closer, or add another spelling under “Also answer to” (for example how it sounds: dum, dome).");
});

// Remembered permissions ("Always allow" choices): listed with a Remove button; the main process owns the file
async function renderGrants() {
  const box = document.getElementById("grants-list");
  const list = await window.setup.grants("list").catch(() => []);
  box.textContent = "";
  if (!list.length) { box.textContent = "Nothing remembered. When you approve the same routine step a few times, the card offers “Always allow”. Sending, paying and submitting always ask."; return; }
  for (const key of list) {
    const row = document.createElement("div");
    row.className = "row";
    const name = document.createElement("span");
    name.textContent = key.startsWith("launch:") ? "Open " + key.slice(7) : key === "return-unknown" ? "Press Return in a box that is not clearly a message" : key;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "Remove";
    rm.addEventListener("click", async () => { await window.setup.grants("revoke", key); renderGrants(); });
    row.append(name, rm);
    box.append(row);
  }
}
renderGrants();

// ---------- several providers at once ----------
const PROVIDERS = {
  agy: { label: "agy (Gemini CLI)", cli: true, hint: "Signed-in agy on this computer. Text only." },
  codex: { label: "Codex", cli: true, hint: "Signed-in Codex CLI on this computer (run codex login once). Text only." },
  claude: { label: "Claude Code", cli: true, key: "token from claude setup-token", model: "model (default haiku)", hint: "Reads screenshots." },
  gemini: { label: "Gemini API", model: "model (optional)", hint: "Fast; reads screenshots and voice. Uses the keys below." },
  openrouter: { label: "OpenRouter", key: "OpenRouter API key", model: "model (default openrouter/free: free models only)", hint: "One key, many models. A model without :free costs money: it stops at the spend caps below.", caps: true },
  cohere: { label: "Cohere", key: "Cohere API key", model: "model (default command-a-03-2025)", hint: "Text; screenshots use its vision model." },
  ollama: { label: "Ollama (this computer)", model: "installed model (default: the first one)", hint: "No key, works offline. Used last. Reads screenshots only if the model supports images.", local: true },
};
const FREE_ORDER = ["gemini", "openrouter", "cohere", "ollama"];
let providerList = [], providerKeys = {}, noCli = false, ollamaInfo = null;

function fullProviderList(stored) {
  const list = Array.isArray(stored) ? stored.map((p) => ({ id: p.id, enabled: p.enabled !== false, model: p.model ?? "", capDay: p.capDay, capMonth: p.capMonth })) : [];
  for (const id of Object.keys(PROVIDERS)) if (!list.some((p) => p.id === id)) list.push({ id, enabled: false, model: "" });
  return list;
}

function providerState(id) {
  if (id === "agy" || id === "codex") return { ok: true, text: "uses the sign-in on this computer" };
  if (id === "ollama") {
    const o = ollamaInfo;
    return !o?.running ? { ok: false, text: "not running (install from ollama.com)" }
      : !o.models.length ? { ok: false, text: "running, but no model installed: ollama pull llama3.2" }
      : { ok: true, text: `${o.models.length} model(s) found${o.vision ? ", can read images" : ""}` };
  }
  const has = Boolean(providerKeys[id]);
  return { ok: has, text: has ? "key saved" : "needs a key" };
}

function renderProviders() {
  const box = $("providers-list");
  box.textContent = "";
  providerList.forEach((p, i) => {
    const spec = PROVIDERS[p.id];
    if (!spec || (spec.cli && noCli)) return; // macOS and Windows: no CLI providers
    const row = document.createElement("div");
    row.className = "prov" + (spec.cli ? " cli-only" : "");
    const on = document.createElement("input");
    on.type = "checkbox"; on.checked = p.enabled; on.setAttribute("aria-label", "Use " + spec.label);
    on.addEventListener("change", () => { p.enabled = on.checked; });
    const name = document.createElement("div");
    name.className = "name";
    const b = document.createElement("b"); b.textContent = spec.label;
    const st = providerState(p.id), em = document.createElement("em"); em.textContent = st.text;
    const hint = document.createElement("small"); hint.className = "muted"; hint.textContent = spec.hint;
    name.append(b, em, hint);
    const tools = document.createElement("div");
    tools.className = "tools";
    if (spec.key) {
      const k = document.createElement("input"); k.type = "password"; k.placeholder = spec.key; k.setAttribute("aria-label", spec.label + " key"); k.autocomplete = "off"; k.spellcheck = false;
      const sv = document.createElement("button"); sv.type = "button"; sv.textContent = "Save key";
      sv.addEventListener("click", async () => {
        const r = await window.setup.providerKey(p.id, k.value);
        if (r?.error) return say(r.error, true);
        providerKeys[p.id] = true; k.value = ""; say("Key saved (encrypted).", false); renderProviders();
      });
      tools.append(k, sv);
    }
    if (spec.model) {
      const m = document.createElement("input"); m.type = "text"; m.value = p.model; m.placeholder = spec.model; m.setAttribute("aria-label", spec.label + " model"); m.maxLength = 100; m.spellcheck = false;
      m.addEventListener("input", () => { p.model = m.value; });
      tools.append(m);
    }
    if (spec.caps) {
      for (const [k, label, def] of [["capDay", "Daily cap US$", 0.5], ["capMonth", "Monthly cap US$", 5]]) {
        const c = document.createElement("input"); c.type = "number"; c.min = "0"; c.step = "0.25"; c.placeholder = `${label} (${def})`; c.value = p[k] ?? "";
        c.setAttribute("aria-label", `${spec.label}: ${label}, default ${def}`);
        c.addEventListener("input", () => { p[k] = c.value === "" ? undefined : Number(c.value); });
        tools.append(c);
      }
    }
    const up = document.createElement("button"), down = document.createElement("button");
    up.type = down.type = "button"; up.textContent = "↑"; down.textContent = "↓";
    up.setAttribute("aria-label", "Try " + spec.label + " earlier"); down.setAttribute("aria-label", "Try " + spec.label + " later");
    up.disabled = i === 0; down.disabled = i === providerList.length - 1;
    up.addEventListener("click", () => { [providerList[i - 1], providerList[i]] = [providerList[i], providerList[i - 1]]; renderProviders(); });
    down.addEventListener("click", () => { [providerList[i + 1], providerList[i]] = [providerList[i], providerList[i + 1]]; renderProviders(); });
    tools.append(up, down);
    row.append(on, name, tools);
    box.append(row);
  });
}

$("free-setup").addEventListener("click", () => {
  document.querySelector('input[name="backend"][value="multi"]').checked = true;
  const by = new Map(providerList.map((p) => [p.id, p]));
  providerList = [...FREE_ORDER.map((id) => ({ ...by.get(id), enabled: true })), ...providerList.filter((p) => !FREE_ORDER.includes(p.id)).map((p) => ({ ...p, enabled: false }))];
  { const or = providerList.find((p) => p.id === "openrouter"); if (!/(:free|^openrouter\/free)$/.test(or.model || "")) or.model = "openrouter/free"; } // keep a free model, replace a paid one
  showKeyBox();
  say("Free setup chosen: add a key for each service you want (Ollama needs none), then Save.", false);
});
$("open-dashboard").addEventListener("click", () => window.setup.action("open-dashboard"));

document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.target.closest("input, select, textarea")) window.close(); }); // not from a field: unsaved values would be lost // keyboard: Escape closes this window
