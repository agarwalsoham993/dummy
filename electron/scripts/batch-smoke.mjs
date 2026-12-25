// "Run on a folder", end to end without any account: companion-batch.js starts pii/batch.py, which asks a stand-in Ollama
// server on localhost. Checks progress lines, results, resume (no repeated requests), Stop, and the Confidential refusal.
// Run: npm run build && node scripts/batch-smoke.mjs
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBatch, allowedFolder } from "../dist/companion-batch.js";

const failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
const root = mkdtempSync(join(tmpdir(), "dom-batch-")), src = join(root, "lectures"), out = join(root, "results");
mkdirSync(src); mkdirSync(join(src, "Confidential")); mkdirSync(out);
for (const n of ["a.txt", "b.md", "c.txt"]) writeFileSync(join(src, n), `Lecture ${n}. The midterm is on 2026-03-01.`);
writeFileSync(join(src, "Confidential", "x.txt"), "PRIVATE");

let asks = 0, delay = 0;
const server = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const send = (d) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(d)); };
    if (req.url === "/api/tags") return send({ models: [{ name: "llama3.2:latest" }] });
    if (req.url === "/api/show") return send({ capabilities: ["completion"] });
    asks++;
    if (body.includes("PRIVATE")) return send({ message: { content: "LEAK" } });
    setTimeout(() => send({ message: { content: body.includes("YYYY-MM-DD") ? "2026-03-01 | midterm" : "- the midterm is on 2026-03-01" }, prompt_eval_count: 5, eval_count: 5 }), delay);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const env = { COMPANION_DATA_DIR: join(root, "data"), COMPANION_OLLAMA_URL: `http://127.0.0.1:${server.address().port}`, PII_STORE: join(root, "none.json") };
const config = { backend: "multi", use_notes: false, providers: [{ id: "ollama", enabled: true, model: "", key: "" }] };
const go = (task = "summarize") => { const ev = []; const run = startBatch({ python: process.env.COMPANION_PYTHON || "python3", script: join(import.meta.dirname, "..", "..", "pii", "batch.py"), config, src, out, task, env, onProgress: (e) => ev.push(e) }); return { run, ev }; };

let r = go();
let end = await r.run.done;
check("first run does all three files and says so live", end.done === 3 && end.failed === 0 && r.ev.filter((e) => e.state === "ok").length === 3 && r.ev.some((e) => e.state === "run"), JSON.stringify(end) + JSON.stringify(r.ev));
check("results are in <out>/summarize, the Confidential file was never sent", existsSync(join(out, "summarize", "a.summary.md")) && !existsSync(join(out, "summarize", "Confidential")) && asks === 3, `asks=${asks}`);
check("the original is unchanged", readFileSync(join(src, "a.txt"), "utf8").startsWith("Lecture a.txt"));
const before = asks;
r = go(); end = await r.run.done;
check("running again asks nothing: everything is already done", asks === before && end.done === 0 && end.left === 0, JSON.stringify(end));

writeFileSync(join(src, "d.txt"), "Fourth lecture. Quiz 2026-04-02."); writeFileSync(join(src, "e.txt"), "Fifth lecture.");
delay = 600; r = go();
await new Promise((res) => setTimeout(res, 300)); r.run.stop();
end = await r.run.done;
check("Stop ends the run, keeps its place and reports it", end.stopped === true && end.left >= 1 && !end.error, JSON.stringify(end));
delay = 0; const mid = asks; r = go(); end = await r.run.done;
check("the next run continues with the rest only", end.left === 0 && asks - mid <= 2 && existsSync(join(out, "summarize", "e.summary.md")), `${JSON.stringify(end)} asks=${asks - mid}`);
r = go("deadlines"); end = await r.run.done;
check("deadlines also writes one combined list", /2026-03-01/.test(readFileSync(join(out, "deadlines", "ALL-deadlines.md"), "utf8")), JSON.stringify(end));
r = go(); r.run.stop(); await r.run.done;
const bad = startBatch({ python: "python3", script: join(import.meta.dirname, "..", "..", "pii", "batch.py"), config, src, out: src, task: "summarize", env, onProgress() {} });
end = await bad.done;
check("an output folder inside the source is refused", /separate/.test(end.error ?? ""), JSON.stringify(end));
check("Confidential folders are refused by the app too", !allowedFolder(join(src, "Confidential")) && allowedFolder(src) && !allowedFolder(join(root, "missing")));
server.close();
console.log(failures.length ? `FAILED: ${failures.join(", ")}` : "all ok");
process.exit(failures.length ? 1 : 0);
