// Watching a program, a download and a page (companion-watch.ts), with stand-ins and one real process. No window. Run: node scripts/watch-smoke.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const W = await import("../dist/companion-watch.js");
for (const [t, want] of [["tell me when train.py finishes", { kind: "program", name: "train.py" }], ["Let me know when the blender process is done.", { kind: "program", name: "blender" }], ["ping me when my download is finished", { kind: "download" }], ["tell me when the download completes", { kind: "download" }],
  ["watch https://uni.edu/grades for \"results\"", { kind: "page", url: "https://uni.edu/grades", word: "results" }], ["watch https://a.b/c", { kind: "page", url: "https://a.b/c", word: "" }], ["stop watching", { kind: "stop", what: "" }], ["stop watching blender", { kind: "stop", what: "blender" }], ["what are you watching?", { kind: "list" }],
  ["watch http://a.b", null], ["watch file:///etc/passwd", null], ["watch the game", null], ["tell me when the war ended and why", null], ["tell me when; rm -rf / finishes", null], ["tell me when it rains", null]]) assert.deepEqual(W.parseWatch(t), want, t);
const ps = W.parsePs("  12    02:05 python3   python3 -u train.py --lr 1\n  13 1-02:00:01 bash /bin/bash /home/a/job.sh\n 14 00:01 firefox /usr/lib/firefox/firefox trainspotting\nbad line\n");
assert.deepEqual(ps.map((p) => [p.pid, p.secs]), [[12, 125], [13, 93601], [14, 1]]);
const who = (n) => W.matching(ps, n).map((p) => p.pid);
assert.deepEqual(W.matching(W.parsePs(" 5 01:00 vim vim train.py\n 6 01:00 vim vim x"), "train.py"), []); assert.equal(W.matching(W.parsePs(" 5 01:00 vim vim train.py"), "vim").length, 1); // an open editor is not the program
assert.deepEqual([who("train.py"), who("train"), who("job"), who("firefox"), who("fire"), who("dinner")], [[12], [12], [13], [14], [], []]);
assert.deepEqual(W.pageLines("<head><title>x</title></head><script>var a='secret'</script><p>Results are&nbsp;out</p><div>12:30:01</div><p>3 Jan 2027</p><li>Tea &amp; Bun</li>"), ["Results are out", "Tea & Bun"]);

const o = { clock: 1e12, told: [], procs: ps, names: ["a.iso.crdownload", "b.pdf"], html: "<p>Exam results: not yet published</p>", file: join(mkdtempSync(join(tmpdir(), "w-")), "w.json") };
const hooks = { now: () => o.clock, file: o.file, procs: async () => o.procs, downloads: async () => o.names, page: async () => { if (o.html === null) throw new Error("503"); return o.html; }, notify: (a, b, u) => o.told.push([a, b, u]) };
const w = W.watcher(hooks), say = (t) => w.command(W.parseWatch(t));
assert.equal(await say("tell me when dinner is done"), null); // no such program: an ordinary sentence
assert.match(await say("tell me when train.py finishes"), /Watching \*\*train.py\*\*, running for 2 min/);
o.procs = [{ ...ps[0], pid: 99 }]; o.clock += 60e3; // it ended, and a new one with the same name does not count
await w.check(); assert.deepEqual(o.told, [["train.py has ended", "It ran for 3 min. I can see that it ended, not whether it worked.", undefined]]);
assert.match(await say("tell me when my download is done"), /a\.iso/); await w.check(); assert.equal(o.told.length, 1);
o.names = ["a.iso", "b.pdf"]; await w.check(); assert.deepEqual(o.told[1].slice(0, 2), ["Download finished", "a.iso"]);
assert.match(await say("tell me when my download is done"), /no unfinished/);
assert.match(await say("watch https://uni.edu/g for grades are out"), /every 15 minutes/);
o.html = "<p>Exam results: soon</p>"; o.clock += 16 * 6e4; await w.check(); assert.equal(o.told.length, 2); // changed, but not what was asked for
const w2 = W.watcher(hooks); assert.deepEqual(w2.labels(), ["uni.edu/g for “grades are out”"]); // kept over a restart
o.html = null; o.clock += 16 * 6e4; await w2.check(); assert.equal(o.told.length, 2);
o.html = "<p>All grades are out now</p>"; o.clock += 16 * 6e4; await w2.check(); assert.deepEqual(o.told[2], ["uni.edu now says “grades are out”", "All grades are out now", "https://uni.edu/g"]); assert.equal(w2.labels().length, 0);
assert.match(await w2.command({ kind: "page", url: "https://uni.edu/g", word: "grades" }), /already says/);
await w2.command({ kind: "page", url: "https://uni.edu/g", word: "" }); o.html = "<p>All grades are out now</p><p>12:00</p>"; o.clock += 16 * 6e4; await w2.check(); assert.equal(o.told.length, 3); // only a clock changed
o.html += "<p>New: retake list</p>"; o.clock += 16 * 6e4; await w2.check(); assert.equal(o.told[3][1], "New: retake list");
o.html = null; for (let i = 0; i < 8; i++) { o.clock += 9 * 16 * 6e4; await w2.check(); } assert.match(o.told[4][0], /stopped watching/); assert.equal(w2.labels().length, 0);
assert.match(await w2.command({ kind: "stop", what: "" }), /not watching/);
o.html = "<p>hello there</p>"; o.told.length = 0;
await w2.command({ kind: "page", url: "https://uni.edu/a", word: "" }); await w2.command({ kind: "page", url: "https://uni.edu/b", word: "" }); assert.deepEqual(w2.labels(), ["uni.edu/a", "uni.edu/b"]); // two pages of one site
assert.match(await w2.command(W.parseWatch("stop watching uni.edu/b")), /uni\.edu\/b/); assert.deepEqual(w2.labels(), ["uni.edu/a"]);
{ let release; const slow = W.watcher({ ...hooks, file: o.file + "2", page: () => (release ? new Promise((r) => (release = r)) : Promise.resolve("<p>old text</p>")) }); await slow.command({ kind: "page", url: "https://a.b/", word: "" }); release = () => {}; o.clock += 16 * 6e4; const checking = slow.check(); await new Promise((r) => setTimeout(r, 10)); await slow.command({ kind: "stop", what: "" }); release("<p>brand new text</p>"); await checking; assert.equal(o.told.length, 0); } // stopped while the page was loading
o.html = null; o.clock += 15 * 864e5; await w2.check(); assert.equal(w2.labels().length, 0); assert.match(o.told[0][1], /14 days are over/); // over, even with the site down
assert.equal(W.matching(ps, "firefox.exe").length, 1);
o.html = `<p>${"long ".repeat(100)}needle</p>`; assert.match(await w2.command({ kind: "page", url: "https://a.b/", word: "needle" }), /already says/);
if (process.platform !== "win32") { // a real program, through the real ps
  const real = W.watcher({ ...hooks, now: Date.now, procs: async () => W.parsePs(execFileSync("ps", ["-ww", "-u", String(process.getuid()), "-o", "pid=,etime=,comm=,args="]).toString()) });
  const child = spawn("sleep", ["30"]); await new Promise((r) => setTimeout(r, 300));
  const list = W.parsePs(execFileSync("ps", ["-ww", "-u", String(process.getuid()), "-o", "pid=,etime=,comm=,args="]).toString()); assert.ok(list.some((p) => p.pid === child.pid && p.args === "sleep 30"), "ps is read");
  assert.match(await real.command({ kind: "program", name: "sleep" }), /Watching \*\*sleep/); child.kill(); real.stop();
}
console.log("watch ok");
