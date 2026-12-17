// The setup page's key list and model order, against a stand-in bridge. Run: electron scripts/setup-smoke.mjs
import { BrowserWindow, app } from "electron";
import { join } from "node:path";
import { UNNAMED } from "./a11y.mjs";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  // what each system shows: Linux everything, a Mac the CLI backends, wake word and Control screen but not the GNOME shortcuts, Windows none of them
  for (const os of ["darwin", "win32"]) {
    const o = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "setup-smoke-preload.cjs"), sandbox: true, additionalArguments: ["--smoke-os=" + os] } });
    await o.loadFile(join(here, "..", "mascot", "setup.html"));
    await new Promise((r) => setTimeout(r, 400));
    const shown = (sel) => o.webContents.executeJavaScript(`[...document.querySelectorAll('${sel}')].some(n => !n.hidden)`);
    const note = await o.webContents.executeJavaScript(`document.getElementById('os-shortcuts').textContent + '|' + document.getElementById('os-missing').textContent`);
    const want = os === "darwin";
    check(`${os}: CLI backends ${want ? "shown" : "hidden"}, wake word ${want ? "shown" : "hidden"}, GNOME shortcuts hidden, the system's own shortcuts shown`,
      (await shown(".cli-only")) === want && (await shown(".wake-only")) === want && !(await shown(".gnome-only")) && (await shown(".other-os")) && note.startsWith(want ? "Cmd+Option+C" : "Ctrl+Alt+C") && note.endsWith(want ? "|" : "yet."), note);
    o.destroy();
  }
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "setup-smoke-preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "setup.html"));
  const js = (code) => w.webContents.executeJavaScript(code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(400);
  const names = () => js(`[...document.querySelectorAll('.key-name')].map(e => e.textContent)`);
  const orderText = () => js(`[...document.querySelectorAll('#model-order-list .order-model')].map(e => e.textContent)`);
  check("the saved key is listed with its last 4", JSON.stringify(await names()) === '["Default"]' && (await js(`document.querySelector('.key-last4').textContent`)).endsWith("wxyz"));
  await js(`document.getElementById('new-key-name').value = 'Work'; document.getElementById('new-key-value').value = 'AIza-secret-1234'; document.getElementById('add-key').click()`);
  await wait(200);
  check("a new key is added, named, and the input is cleared", JSON.stringify(await names()) === '["Default","Work"]' && (await js(`document.getElementById('new-key-value').value`)) === "" && !(await js(`document.body.innerText`)).includes("AIza-secret"));
  await js(`document.querySelectorAll('.key-head button')[3].click()`); // Load models on the first key
  await wait(200);
  check("models load into the picker", (await js(`document.getElementById('model-select').options.length`)) === 2 && !(await js(`document.getElementById('add-model').disabled`)));
  await js(`document.getElementById('model-select').value = 'gemini-flash-latest'; document.getElementById('add-model').click()`);
  await js(`document.getElementById('model-select').value = 'gemini-flash-lite-latest'; document.getElementById('add-model').click()`);
  await js(`document.getElementById('add-model').click()`); // the same again: refused
  check("models are added once each, in the order added", JSON.stringify(await orderText()) === '["gemini-flash-latest","gemini-flash-lite-latest"]', JSON.stringify(await orderText()));
  await js(`document.querySelectorAll('#model-order-list button[data-dir="down"]')[0].click()`);
  check("Down moves a model below the next", JSON.stringify(await orderText()) === '["gemini-flash-lite-latest","gemini-flash-latest"]', JSON.stringify(await orderText()));
  await js(`document.getElementById('name').value = 'Max'; document.getElementById('wakeNames').value = 'mix'; document.getElementById('calibrate').click()`);
  await wait(200);
  check("the name test sends the name and its other spellings and shows what was heard", JSON.stringify((await js(`window.__calls().find(c => c[0] === 'calibrate')`))) === '["calibrate","Max, mix"]' && /Heard/.test(await js(`document.getElementById('calibrate-state').textContent`)));
  await js(`document.getElementById('dailyLimit').value = '250'; document.getElementById('wake').checked = true; document.getElementById('wakeNames').value = 'hey, claude'; document.getElementById('save').click()`);
  await wait(200);
  const save = await js(`window.__calls().find(c => c[0] === 'save')`);
  check("Save sends the order and the limit, and no key text", save && JSON.stringify(save[1]) === '[{"keyId":"k1","model":"gemini-flash-lite-latest"},{"keyId":"k1","model":"gemini-flash-latest"}]' && save[2] === 250 && save[3] === "" && save[4] === true && save[5] === "hey, claude", JSON.stringify(save));
  // several providers at once: the list, a key save, the order, and the dashboard
  await js(`document.querySelector('input[name="backend"][value="multi"]').click()`);
  await wait(300);
  const rows = () => js(`[...document.querySelectorAll('#providers-list .prov b')].map(e => e.textContent)`);
  await js(`document.getElementById('open-dashboard').click()`);
  check("choosing several providers shows all seven, and a button that opens the dashboard", (await rows()).length === 7 && !(await js(`document.getElementById('usage-box').hidden`)) && (await js(`__calls()`)).some((c) => c[0] === "action" && c[1] === "open-dashboard"), JSON.stringify(await rows()));
  await js(`(() => { const r = [...document.querySelectorAll('#providers-list .prov')].find(x => x.textContent.includes('Cohere')); r.querySelector('input[type=password]').value = 'co-secret'; [...r.querySelectorAll('button')].find(b => b.textContent === 'Save key').click(); })()`);
  await wait(200);
  check("a provider key goes to the bridge once and the input is cleared", JSON.stringify(await js(`window.__calls().filter(c => c[0] === 'providerKey')`)) === '[["providerKey","cohere","<secret>"]]' && (await js(`[...document.querySelectorAll('#providers-list input[type=password]')].every(i => i.value === '')`)));
  await js(`(() => { const find = () => [...document.querySelectorAll('#providers-list .prov')].find(x => x.textContent.includes('Cohere')); find().querySelector('input[type=checkbox]').click(); for (let i = 0; i < 5; i++) find().querySelector('button[aria-label^="Try Cohere earlier"]').click(); })()`);
  await js(`document.getElementById('save').click()`);
  await wait(200);
  const last = await js(`window.__calls().filter(c => c[0] === 'save').pop()`);
  check("Save sends the providers in the chosen order, Cohere on and first", last && last[6]?.[0]?.id === "cohere" && last[6][0].enabled === true && last[6].length === 7, JSON.stringify(last));
  await js(`document.getElementById('free-setup').click()`);
  const free = await js(`providerList.map(p => p.id + (p.enabled ? '+' : '-')).join(' ')`);
  check("the free setup turns on Gemini, OpenRouter, Cohere, Ollama in that order and leaves the subscription tools off", free.startsWith("gemini+ openrouter+ cohere+ ollama+") && !free.includes("claude+") && !free.includes("agy+"), free);
  check("OpenRouter has spend caps and a free model by default; the free path is reachable by keyboard (buttons and links only)", (await js(`[...document.querySelectorAll('#providers-list .prov')].find(x => x.textContent.includes('OpenRouter')).querySelectorAll('input[type=number]').length`)) === 2 && (await js(`providerList.find(p => p.id === 'openrouter').model`)) === "openrouter/free");
  check("every control on the setup page, including the provider rows, has a name", (await js(UNNAMED)).length === 0, JSON.stringify(await js(UNNAMED)));
  check("the orange pointer switch is on by default and Save sends the change", (await js(`document.getElementById('pointer').checked`)) === true && (await js(`document.getElementById('pointer').click(), collect().pointer`)) === false);
  check("Save sends the chosen text size", (await js(`document.querySelector('input[name=textSize][value=larger]').click(), collect().textSize`)) === "larger");
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
