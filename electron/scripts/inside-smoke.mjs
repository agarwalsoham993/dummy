// Search inside documents (companion-inside.ts) and "check yourself" (companion-check.ts). The index is a stand-in, or with
// REAL_INDEX=1 this computer's own (only for a throwaway machine). Run: node scripts/inside-smoke.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const I = await import("../dist/companion-inside.js"), { parseFind } = await import("../dist/companion-files.js"), { isCheck, sayCheck } = await import("../dist/companion-check.js");
const now = new Date(2026, 11, 23, 10).getTime(), words = (s) => I.parseInside(s, now)?.words.join(" ") ?? null;

for (const [s, w] of [["find the pdf that mentions Lyapunov", "lyapunov"], ["Which document contains “state space”?", "state space"], ["find my slides that mention PID control from last week", "pid control"], ["search my documents for Nyquist plot", "nyquist plot"],
  ["please find a file containing the word Überschwingen", "überschwingen"], ["find pdf files that mention kalman", "kalman"],
  ["find the pdf about kalman", null], ["search the web for kalman", null], ["search my email for invoices", null], ["which country contains the most lakes", null], ["find the answer that mentions x", null], ["search for kalman", null], ["what says the fox", null]]) assert.equal(words(s), w, s);
assert.deepEqual(I.parseInside("find the pdf that mentions kalman", now).exts, ["pdf"]);
{ const f = I.parseInside("find documents that mention kalman from last week", now); assert.equal(new Date(f.from).getDate(), 14); assert.equal(new Date(f.to).getDate(), 21); }
assert.equal(parseFind("find the pdf about thermodynamics from last week", now).words.join(), "thermodynamics"); // the search by name still reads its dates
// nothing typed can leave the quotes of a query
for (const s of ['find the pdf that mentions x" } ; DROP ALL ; { "y', "find the pdf that mentions kalman\\\" || kMDItemFSName == \"*", "search my documents for a* OR b^ (c)"]) {
  const f = I.parseInside(s, now); if (!f) continue;
  assert.ok(f.words.every((w) => /^[\p{L}\p{N}]+$/u.test(w)), JSON.stringify(f.words));
  assert.equal(I.sparql(f.words).split('"').length, 5); assert.equal(I.spotlight(f.words).split('"').length, 1 + 2 * f.words.length);
}

const home = realpathSync(mkdtempSync(join(tmpdir(), "inside-"))), put = (rel, days = 0) => { const p = join(home, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, "kalman"); utimesSync(p, (now - days * 864e5) / 1e3, (now - days * 864e5) / 1e3); return p; };
const good = [put("Documents/a b (1) ü.pdf", 1), put("Documents/old.pdf", 40)];
const never = [put("Documents/Confidential/s.pdf"), put("confidential/t.pdf"), put(".cache/h.pdf"), put("code/node_modules/x/r.pdf"), put("Documents/run.sh"), join(home, "gone.pdf")];
symlinkSync(join(home, "Documents", "Confidential"), join(home, "Documents", "link")); never.push(join(home, "Documents", "link", "s.pdf"));
const outside = mkdtempSync(join(tmpdir(), "out-")); writeFileSync(join(outside, "o.pdf"), "x"); never.push(join(outside, "o.pdf"), home + "-other/x.pdf");
const all = [...never, ...good], f = I.parseInside("find documents that mention kalman", now), names = (r) => r.map((h) => h.path);
let ran = [];
const linux = async (c, a) => (ran.push([c, ...a]), "Results:\n" + all.map((p) => "  " + pathToFileURL(p).href + "\n").join("")), mac = async (c, a) => (ran.push([c, ...a]), all.map((p) => p + "\0").join(""));
assert.deepEqual(names(await I.findInside(f, "linux", home, linux)), good); assert.equal(ran[0][0], "tinysparql"); assert.ok(ran[0].at(-1).includes('fts:match "kalman"') && ran[0].at(-1).includes("/confidential/"));
assert.deepEqual(names(await I.findInside(f, "darwin", home, mac)), good); assert.deepEqual(ran[1].slice(0, 4), ["mdfind", "-0", "-onlyin", home]);
assert.deepEqual(names(await I.findInside(I.parseInside("find documents that mention kalman yesterday", now), "linux", home, linux)), [good[0]]);
assert.deepEqual(names(await I.findInside(I.parseInside("find the slides that mention kalman", now), "linux", home, linux)), good); // slides are often PDFs
const older = async (c, a) => { if (c === "tinysparql") throw new Error("ENOENT"); return linux(c, a); }; ran = [];
assert.equal((await I.findInside(f, "linux", home, older)).length, 2); assert.deepEqual(ran[0].slice(0, 2), ["tracker3", "sparql"]);
const none = async () => { throw new Error("ENOENT"); };
for (const os of ["linux", "darwin", "win32"]) { assert.equal(await I.findInside(f, os, home, none), null, os); assert.equal(await I.hasIndex(os, none), false, os); }
assert.equal(await I.hasIndex("linux", async () => "Results:\n  None"), true); assert.equal(await I.hasIndex("darwin", async () => "/:\n\tIndexing disabled."), false);
rmSync(home, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true });

for (const s of ["check yourself", "/check", "Is everything working?", "are you ok", "self-test"]) assert.ok(isCheck(s), s);
for (const s of ["check yourself for errors in this essay", "is everything working in my code", "check"]) assert.ok(!isCheck(s), s);
const said = sayCheck([{ ok: true, what: "Python" }, { ok: false, what: "keys", fix: "unlock it" }, { ok: null, what: "notes", fix: "not set" }]);
assert.ok(said.startsWith("### 1 thing needs attention\n- **keys**: unlock it") && said.includes("- notes: not set") && said.endsWith("**Working:** Python.")); assert.ok(sayCheck([{ ok: true, what: "x" }]).startsWith("### Everything"));
console.log("inside ok");
