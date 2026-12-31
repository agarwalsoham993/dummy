// Every command the "/" menu and "help" promise is one Dom really understands, so the list cannot drift from the code. Run: node scripts/menu-smoke.mjs
import assert from "node:assert/strict";
await import("../mascot/menu.js");
const { ALL, match, isHelp, help } = globalThis.Menu;
const [{ parseDay }, { parseFind, parseTidy }, { parseWatch }, { parseLocal }, { parseInside }, { isCheck }, { parseUpdate }] = await Promise.all(["day", "files", "watch", "local", "inside", "check", "update"].map((m) => import(`../dist/companion-${m}.js`)));
const FILL = { "… due friday 5pm": ["essay"], "done with …": ["essay"], "card: … = …": ["Kp", "gain"], "find the pdf about …": ["springs"], "find the document that mentions …": ["Lyapunov"], "tell me when … finishes": ["train.py"], "watch https://… for …": ["uni.edu/x", "results"], "remind me in 20 minutes to …": ["stretch"] };
for (const [cmd] of ALL) {
  let i = 0;
  const text = cmd.replace(/…/g, () => FILL[cmd]?.[i++] ?? assert.fail("no example for " + cmd));
  const page = /^\/(dashboard|day|chats|storage|settings|batch)$/.test(text); // the page's own (mascot.js)
  assert.ok(page || parseDay(text) || parseFind(text) || parseTidy(text) || parseWatch(text) || parseLocal(text) || parseInside(text) || isCheck(text) || parseUpdate(text), "not understood: " + text);
  assert.ok(help().includes(cmd));
}
assert.equal(match("/").length, 7); assert.deepEqual(match("/quiz").map((x) => x[0]), ["quiz me"]); assert.deepEqual(match("quiz"), []); assert.deepEqual(match("/zzz"), []); assert.deepEqual(match("/batch stop"), []);
for (const t of ["help", "/help", "What can you do?", "show me all commands"]) assert.ok(isHelp(t), t);
for (const t of ["help me write an essay", "what can you do about noise", "commands in bash"]) assert.ok(!isHelp(t), t);
console.log("menu ok");
