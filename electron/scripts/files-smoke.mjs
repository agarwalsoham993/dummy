// Find a file and tidy Downloads (companion-files.ts), on made-up files in a temp folder. No window. Run: node scripts/files-smoke.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const F = await import("../dist/companion-files.js");
const now = new Date(2026, 11, 23, 15).getTime(), DAY = 864e5;
const root = mkdtempSync(join(tmpdir(), "files-"));
const put = (p, text = p, days = 5) => { const f = join(root, p); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, text); const t = new Date(now - days * DAY); utimesSync(f, t, t); return f; };

// what is a file search and what is a question
for (const [t, ok] of [["find the pdf about thermodynamics from last week", 1], ["where is my resume document?", 1], ["find my latest screenshot", 1], ["show me the slides on kalman filters", 1], ["find the last pdf I downloaded", 1], ["find my newest download", 1],
  ["find the invoice for Anna", 0], ["where is Paris", 0], ["find the file", 0], ["find the pdf link on this page", 0], ["find a file in the repo that parses dates", 0], ["show me how to merge pdfs", 0], ["what is a pdf file", 0], ["find pdf about a b c d e f g h", 0]]) assert.equal(Boolean(F.parseFind(t, now)), Boolean(ok), t);
const q = F.parseFind("find the pdf about thermodynamics from last week", now);
assert.deepEqual([q.words, q.exts, new Date(q.from).getDate(), new Date(q.to).getDate()], [["thermodynamics"], ["pdf"], 14, 21]);
assert.equal(new Date(F.parseFind("find photos from december", now).from).getFullYear(), 2026);
assert.equal(new Date(F.parseFind("find photos from march", new Date(2026, 1, 1).getTime()).from).getFullYear(), 2025);

put("Documents/Thermodynamics notes.pdf", "a", 5); put("Documents/thermodynamics old.pdf", "b", 60); put("Downloads/Résumé 2026.docx", "c", 3); put("Documents/thermodynamics.docx", "d", 5);
put("Documents/Confidential/thermodynamics secret.pdf", "x", 5); put("Documents/.hidden/thermodynamics.pdf", "x", 5); put("code/node_modules/x/thermodynamics.pdf", "x", 5);
put("Pictures/Screenshots/Screenshot from 1.png", "s", 2); put("Pictures/cat.png", "s", 1); put("Downloads/resume installer.sh", "x", 1); put("Downloads/payload.js", "x", 1); put("Downloads/payload.wsf", "x", 1);
if (process.platform !== "win32") symlinkSync(join(root, "Documents"), join(root, "loop"));
const names = async (t) => (await F.findFiles(F.parseFind(t, now), [root])).hits.map((h) => h.name);
assert.deepEqual(await names("find the pdf about thermodynamics from last week"), ["Thermodynamics notes.pdf"]);
assert.deepEqual(await names("find thermodynamics pdfs"), ["Thermodynamics notes.pdf", "thermodynamics old.pdf"]);
assert.deepEqual(await names("where is my resume file"), ["Résumé 2026.docx"]); // accents do not matter; a script is never offered
assert.deepEqual(await names("find my latest screenshot"), ["Screenshot from 1.png"]);
assert.equal((await F.findFiles(F.parseFind("find thermodynamics pdfs", now), [root], { limit: 1 })).cut, true); // says when it stopped early

assert.deepEqual((await F.findFiles(F.parseFind("find thermodynamics pdfs", now), [join(root, "Downloads")], { then: [root] })).hits.length, 2); // not in the first folders: the rest is searched
assert.deepEqual((await F.findFiles(F.parseFind("find thermodynamics pdfs", now), [join(root, "Documents")], { then: [root], max: 1 })).hits.length, 1);

// tidy: preview, move, never replace, duplicates aside, undo exactly
for (const [t, w] of [["tidy my downloads", "tidy"], ["Organise downloads folder", "tidy"], ["undo tidy", "undo"], ["clean my room", null], ["tidy my downloads and delete old ones", null]]) assert.equal(F.parseTidy(t), w, t);
for (const [told, want] of [["/home/a", "/home/a/Downloads"], ["", "/home/a/Downloads"], ["/", "/home/a/Downloads"], ["/home", "/home/a/Downloads"], ["/home/a/Téléchargements", "/home/a/Téléchargements"], ["/data/dl", "/data/dl"]]) if (process.platform !== "win32") assert.equal(F.downloadsDir(told, "/home/a"), want, told); // never the home folder itself
const dl = join(root, "dl"), journal = join(root, "state", "tidy.json");
put("dl/a.pdf", "A"); put("dl/a (1).pdf", "A"); put("dl/b.png", "B"); put("dl/weird.xyz", "W"); put("dl/big.iso.crdownload", "P"); put("dl/setup.exe", "S"); put("dl/.secret", "H"); put("dl/mine/inside.pdf", "I"); put("dl/Images/b.png", "OTHER"); writeFileSync(join(dl, "fresh.pdf"), "just now");
const before = () => readdirSync(dl, { recursive: true }).sort().map((f) => { try { return f + "=" + readFileSync(join(dl, f), "utf8"); } catch { return f; } });
const was = before();
const p = await F.planTidy(dl, Date.now() + 2 * 3600e3 - 2 * 3600e3); // real clock: ctime is now for every made file, so all are "new"
assert.equal(p.moves.length, 0); assert.ok(p.left >= 5);
const later = Date.now() + 2 * 3600e3; utimesSync(join(dl, "fresh.pdf"), new Date(later), new Date(later));
const plan = await F.planTidy(dl, later);
assert.deepEqual(plan.counts, { Documents: 1, Duplicates: 1, Images: 1, Installers: 1 }); assert.equal(plan.left, 3);
assert.match(F.sayPlan(plan), /Move 4 files[\s\S]*Duplicates: 1 \(exact copies[\s\S]*3 stay[\s\S]*Nothing is deleted/);
assert.deepEqual(before(), was); // planning changes nothing
assert.deepEqual(await F.doTidy(plan, journal), { moved: 4, failed: 0 });
assert.equal(readFileSync(join(dl, "Images", "b.png"), "utf8"), "OTHER"); assert.equal(readFileSync(join(dl, "Images", "b (1).png"), "utf8"), "B");
assert.ok(existsSync(join(dl, "Duplicates", "a (1).pdf")) && existsSync(join(dl, "Documents", "a.pdf")) && existsSync(join(dl, "mine", "inside.pdf")));
assert.deepEqual(await F.undoTidy(journal), { back: 4, kept: 0 }); assert.deepEqual(before(), was); assert.equal(await F.undoTidy(journal), null);
// a file that appears at the target between preview and move, and an old name used again before the undo
const plan2 = await F.planTidy(dl, later); mkdirSync(join(dl, "Documents")); writeFileSync(join(dl, "Documents", "a.pdf"), "YOURS");
assert.deepEqual(await F.doTidy(plan2, journal), { moved: 3, failed: 1 }); assert.equal(readFileSync(join(dl, "Documents", "a.pdf"), "utf8"), "YOURS"); assert.equal(readFileSync(join(dl, "a.pdf"), "utf8"), "A");
writeFileSync(join(dl, "setup.exe"), "NEW"); assert.deepEqual(await F.undoTidy(journal), { back: 2, kept: 1 }); assert.equal(readFileSync(join(dl, "setup.exe"), "utf8"), "NEW"); assert.equal(readFileSync(join(dl, "Installers", "setup.exe"), "utf8"), "S");
// changed after the preview, replaced after the move, and a "Documents" that is really a link elsewhere: all left alone
{ const plan3 = await F.planTidy(dl, later); writeFileSync(join(dl, "b.png"), "CHANGED since"); await F.doTidy(plan3, journal); assert.equal(readFileSync(join(dl, "b.png"), "utf8"), "CHANGED since");
  const m = plan3.moves.find((x) => existsSync(x.to)); rmSync(m.to); writeFileSync(join(dl, "tmp-new"), "ANOTHER FILE"); (await import("node:fs")).renameSync(join(dl, "tmp-new"), m.to); const u = await F.undoTidy(journal); assert.ok(u.kept >= 1); assert.equal(readFileSync(m.to, "utf8"), "ANOTHER FILE"); }
if (process.platform !== "win32") { const d2 = join(root, "dl2"), out = join(root, "elsewhere"); mkdirSync(d2); mkdirSync(out); symlinkSync(out, join(d2, "Documents")); writeFileSync(join(d2, "a.pdf"), "A"); const p4 = await F.planTidy(d2, later); assert.equal(p4.moves.length, 1); assert.deepEqual(await F.doTidy(p4, journal), { moved: 0, failed: 1 }); assert.deepEqual(readdirSync(out), []); assert.ok(existsSync(join(d2, "a.pdf")));
  symlinkSync(join(root, "Documents", "Confidential"), join(root, "innocent")); assert.equal((await F.findFiles(F.parseFind("find thermodynamics pdfs", now), [join(root, "innocent"), join(root, "Documents", "Confidential")])).hits.length, 0); }
{ const d3 = join(root, "dl3"); mkdirSync(d3); writeFileSync(join(d3, "x.dat"), "same"); writeFileSync(join(d3, "y.dat"), "same"); assert.equal((await F.planTidy(d3, later)).moves.length, 0); } // copies of an unknown kind stay too
assert.deepEqual(await names("find file payload"), []);
{ // a crash after a copy (a disk without links): both names or only the new one exist, and the inode is another
  const d = join(root, "dl5"); mkdirSync(join(d, "Documents"), { recursive: true }); const t = new Date(now); for (const f of ["a.pdf", "Documents/a.pdf", "Documents/b.pdf"]) { writeFileSync(join(d, f), "A"); utimesSync(join(d, f), t, t); }
  const id = { size: 1, mtime: now, ino: 1 }; writeFileSync(journal, JSON.stringify({ dir: d, at: 1, moves: ["a", "b"].map((x) => ({ from: join(d, x + ".pdf"), to: join(d, "Documents", x + ".pdf"), id })) }));
  assert.deepEqual(await F.undoTidy(journal), { back: 1, kept: 1 }); assert.ok(existsSync(join(d, "a.pdf")) && existsSync(join(d, "b.pdf")) && existsSync(join(d, "Documents", "a.pdf"))); }
// a journal that points outside its folder moves nothing
writeFileSync(join(root, "victim.txt"), "V"); writeFileSync(journal, JSON.stringify({ dir: dl, at: 1, moves: [{ from: join(dl, "x.txt"), to: join(root, "victim.txt") }, { from: join(dl, "..", "y.txt"), to: join(dl, "weird.xyz") }] }));
await F.undoTidy(journal); assert.equal(readFileSync(join(root, "victim.txt"), "utf8"), "V"); assert.ok(existsSync(join(dl, "weird.xyz")));
rmSync(root, { recursive: true, force: true });
console.log("files ok");
