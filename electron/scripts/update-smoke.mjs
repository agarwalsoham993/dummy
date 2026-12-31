// "check for updates" with a stand-in for GitHub: every answer it can give, and the one command an update runs. Run: node scripts/update-smoke.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const U = await import("../dist/companion-update.js");
for (const t of ["check for updates", "Is there a new version?", "are you up to date?", "/update", "what's new"]) assert.equal(U.parseUpdate(t), "check", t);
for (const t of ["update yourself", "Dom, update yourself please", "install the update"]) assert.equal(U.parseUpdate(t), "update", t);
for (const t of ["update my resume", "what's new in python 3.13", "check for updates to the syllabus", "update the table now", "is there a new version of ROS"]) assert.equal(U.parseUpdate(t), null, t);
const head = "a".repeat(40), old = "b1b1b1b", asked = [];
const github = (compare, status = 200) => async (url, accept) => { asked.push(url); return accept.endsWith("sha") ? { status, text: head } : compare; };
const ahead = { status: 200, text: JSON.stringify({ status: "ahead", ahead_by: 3, commits: [{ commit: { message: "First **thing**\n\nbody" } }, { commit: { message: "Docs: x" } }, { commit: { message: "Second <b>\u001b[31m [skip ci]" } }] }) };
let n = await U.lookForUpdate(old, old, github(ahead));
assert.equal(n.state, "behind"); assert.deepEqual([n.count, n.changes.length], [3, 2]); assert.ok(!/[<>*\u001b]/.test(n.changes.join())); assert.ok(n.changes[0].startsWith("Second"), "newest first");
assert.ok(U.sayNews(n, old, "linux", true).includes("update yourself")); assert.ok(U.sayNews(n, old, "win32", false).includes("irm https://raw"));
assert.ok(asked.every((u) => u.startsWith("https://api.github.com/repos/agarwalsoham993/dummy/")), "only GitHub is asked, about this project"); assert.equal(asked.length, 2);
assert.equal((await U.lookForUpdate("aaaaaaa", "aaaaaaa", github(ahead))).state, "newest");
n = await U.lookForUpdate(old, "aaaaaaa", github(ahead)); assert.equal(n.state, "restart"); assert.ok(U.sayNews(n, old, "linux", true).includes("Quit Dom and open it again"));
for (const c of [{ status: 404, text: "" }, { status: 200, text: '{"status":"diverged"}' }, { status: 200, text: "not json" }]) assert.equal((await U.lookForUpdate(old, old, github(c))).state, "other");
assert.equal((await U.lookForUpdate("", "", github(ahead))).state, "other");
await assert.rejects(U.lookForUpdate(old, old, github(ahead, 403)), /pause/);
// too many questions from this network: the public feed answers instead
const entry = (sha, title) => `<entry><id>tag:github.com,2008:Grit::Commit/${sha}</id><title>\n  ${title}\n </title></entry>`, feed = `<feed><id>x</id><title>Recent</title>${entry(head, "Dom&#39;s &lt;b&gt;new&lt;/b&gt; thing")}${entry("c".repeat(40), "Docs: y")}${entry(old + "0".repeat(33), "Old")}</feed>`;
const limited = (which) => async (url, accept) => (url.endsWith(".atom") ? { status: 200, text: feed } : accept.endsWith("sha") && which === "compare" ? { status: 200, text: head } : { status: 403, text: "" });
for (const w of ["both", "compare"]) { n = await U.lookForUpdate(old, old, limited(w)); assert.deepEqual([n.state, n.sha, n.count, n.changes.length], ["behind", head, 2, 1], w); assert.match(n.changes[0], /^Dom's\s+b\s+new/); }
assert.equal((await U.lookForUpdate("aaaaaaa", "aaaaaaa", limited("both"))).state, "newest"); assert.equal((await U.lookForUpdate(old, "aaaaaaa", limited("both"))).state, "restart"); assert.equal((await U.lookForUpdate("ddddddd", "ddddddd", limited("both"))).state, "other");
 await assert.rejects(U.lookForUpdate(old, old, async () => ({ status: 200, text: "<html>" })));
// the command: a stand-in curl shows what it fetches, and a failed download runs nothing and is reported
if (process.platform !== "win32") {
  const c = U.updateCommand(head, "/tmp/some where/.clawd"), bin = mkdtempSync(join(tmpdir(), "upd-")), env = { ...process.env, ...c.env, PATH: bin + ":" + process.env.PATH };
  const curl = (body) => { writeFileSync(join(bin, "curl"), "#!/bin/sh\n" + body); chmodSync(join(bin, "curl"), 0o755); };
  curl(`echo "$@" > ${bin}/args; echo 'echo "ref $CLAWD_SHA home $CLAWD_HOME"'`);
  assert.equal(execFileSync(c.cmd, c.args, { env }).toString().trim(), `ref ${head} home /tmp/some where/.clawd`);
  assert.ok(readFileSync(join(bin, "args"), "utf8").includes(`/${head}/install.sh`));
  curl("echo 'echo must-not-run'; exit 22"); assert.throws(() => execFileSync(c.cmd, c.args, { env, stdio: "pipe" }));
}
console.log("update ok");
