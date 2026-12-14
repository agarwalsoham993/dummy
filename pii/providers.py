#!/usr/bin/env python3
"""Several AI providers connected at once, with automatic switching and a usage ledger.

The user connects any of: agy, claude (Claude Code), codex, gemini (API), openrouter, cohere. Each saved provider is an
entry {"id", "key", "model", "enabled"}; the ORDER of the entries is the priority. For one request the Router
  1. keeps the entries that can do the job (enabled, a key where one is needed, vision when a screenshot is attached,
     the task is one the provider offers: voice is Gemini only),
  2. puts the ones that failed a moment ago (quota, overload, bad key) last, not away,
  3. tries them in order and returns the first answer, noting who answered, how long it took and the tokens used.
The ledger (usage.json "prov") keeps per-provider requests, errors, fallbacks, latency and tokens for the dashboard.

Providers that need a process (agy, claude, codex) and Gemini are built by brain.py and given to the Router as
"makers", so this file has no dependency on brain.py. openrouter and cohere are plain HTTPS calls, made here.
"""
import contextlib
import json
import os
import re
import threading
import time

# id -> what it is. vision: can read a screenshot; tasks: what it may be used for. needs_key: a key/token must be saved.
# cli: runs a local program in the Linux sandbox (so Linux only). A model name left empty means the provider's default.
SPECS = {
    "agy": dict(label="agy (Gemini CLI)", cli=True, needs_key=False, vision=False, tasks={"chat", "plan"}),
    "claude": dict(label="Claude Code", cli=True, needs_key=True, vision=True, tasks={"chat", "plan"}),
    "codex": dict(label="Codex", cli=True, needs_key=False, vision=False, tasks={"chat", "plan"}),
    "gemini": dict(label="Gemini API", cli=False, needs_key=True, vision=True, tasks={"chat", "plan", "voice", "compact"}),
    "openrouter": dict(label="OpenRouter", cli=False, needs_key=True, vision=True, tasks={"chat", "plan", "compact"},
                       model="openrouter/auto"),
    "cohere": dict(label="Cohere", cli=False, needs_key=True, vision=False, tasks={"chat", "plan", "compact"},
                   model="command-a-03-2025", vision_model="command-a-vision-07-2025"),
}
COOLDOWN = {429: 120, 503: 60, 500: 30, 502: 30, 504: 30, 0: 30, 402: 600, 401: 3600, 403: 3600}  # seconds out after an error
RETRYABLE = {0, 204, 402, 404, 408, 429, 500, 502, 503, 504, 401, 403}  # the next provider is tried for these


class ProviderError(RuntimeError):
    """status: HTTP code (0 = no answer/timeout/network, 204 = empty answer, -1 = not usable here). Never holds a key."""
    def __init__(self, message, status=0):
        super().__init__(message)
        self.status = status


# ---------- the ledger ----------

_lock = threading.Lock()
_cool = {}  # provider id -> time.monotonic() until which it goes last


def _blank():
    return {"n": 0, "err": 0, "fallback": 0, "ms": 0, "in": 0, "out": 0, "last_error": "", "last_ok": 0, "last_err_at": 0}


ERR_CLASS = {401: "auth", 403: "auth", 402: "credits", 429: "quota", 408: "timeout", 0: "network/timeout", -1: "unavailable"}
EVENTS_MAX = 600_000  # bytes; the event log keeps its newest half when it grows past this


def error_class(status):
    return ERR_CLASS.get(status) or ("server" if status >= 500 else "other")


def log_event(path, **ev):
    """One line per attempt (counts and error text only, never prompts or answers) for the dashboard's charts."""
    if not path:
        return
    with _lock, contextlib.suppress(OSError):
        ev["t"] = int(time.time())
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as f:
            f.write(json.dumps(ev, separators=(",", ":")) + "\n")
        if os.path.getsize(path) > EVENTS_MAX:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()
            with open(path, "w", encoding="utf-8") as f:
                f.writelines(lines[len(lines) // 2:])


def record(pid, ok, ms=0, tokens_in=0, tokens_out=0, error="", fallback=False, load=None, save=None, cool=0):
    """One attempt by a provider. load/save are brain.py's usage-file helpers (so the file is shared and day-aware)."""
    with _lock, contextlib.suppress(OSError):
        data = load()
        prov = data.setdefault("prov", {})
        p = prov.setdefault(pid, _blank())
        p["n"] += 1
        day = data.setdefault("pday", {}).setdefault(pid, {"n": 0, "err": 0, "in": 0, "out": 0})
        if data.get("pday_for") != data.get("day"):  # a new day starts the day counters again, the totals stay
            data["pday"], data["pday_for"] = {pid: {"n": 0, "err": 0, "in": 0, "out": 0}}, data.get("day")
            day = data["pday"][pid]
        day["n"] += 1
        if ok:
            p["ms"] += int(ms)
            p["in"] += int(tokens_in or 0)
            p["out"] += int(tokens_out or 0)
            p["last_ok"] = int(time.time())
            day["in"] += int(tokens_in or 0)
            day["out"] += int(tokens_out or 0)
        else:
            p["err"] += 1
            day["err"] += 1
            p["last_error"] = re.sub(r"\s+", " ", str(error))[:120]
            p["last_err_at"] = int(time.time())
            p["cool_until"] = int(time.time() + cool)  # for the dashboard: when it is tried first again
        if fallback:
            p["fallback"] += 1
        save(data)


def dashboard(load, entries=None, now=None):
    """What the dashboard shows: one row per saved provider, today's and all-time numbers, and who is cooling down."""
    data = load()
    prov, pday = data.get("prov", {}), data.get("pday", {}) if data.get("pday_for") == data.get("day") else {}
    rows = []
    for e in entries if entries is not None else [{"id": k} for k in prov]:
        pid = e["id"]
        p, d = prov.get(pid) or _blank(), pday.get(pid) or {"n": 0, "err": 0, "in": 0, "out": 0}
        ok = max(0, p["n"] - p["err"])
        rows.append({
            "id": pid, "label": SPECS.get(pid, {}).get("label", pid), "model": e.get("model") or SPECS.get(pid, {}).get("model", ""),
            "enabled": e.get("enabled", True), "today": d, "total": {"n": p["n"], "err": p["err"], "fallback": p["fallback"],
                                                                   "in": p["in"], "out": p["out"], "avg_ms": int(p["ms"] / ok) if ok else 0},
            "last_error": p["last_error"], "last_ok": p["last_ok"],
            "cooling_secs": max(0, int(p.get("cool_until", 0) - (now or time.time()))),
        })
    return {"day": data.get("day"), "reset_at": data.get("reset_at"), "providers": rows}


# ---------- the router ----------

def usable(entry, os_name, task, image):
    """(True, "") or (False, why not): can this entry do this request here?"""
    pid = entry["id"]
    spec = SPECS.get(pid)
    if not spec:
        return False, "unknown provider"
    if entry.get("enabled", True) is False:
        return False, "off"
    if spec["cli"] and os_name != "linux":
        return False, "Linux only"
    if spec["needs_key"] and not entry.get("key"):
        return False, "no key"
    if task not in spec["tasks"]:
        return False, f"no {task}"
    if image and not (spec["vision"] or spec.get("vision_model")):
        return False, "no vision"
    return True, ""


class Router:
    """Looks like one session to Brain (turn/turns/close) but answers from the best working provider of the moment."""
    turns = 0
    stateless = True  # a different provider may answer each time: every prompt carries the chat history itself

    def __init__(self, entries, makers, os_name="linux", ledger=None, budget=75, order=None, events=None):
        """entries: the saved providers in priority order. makers: id -> fn(entry) returning an object with
        turn(prompt, image, task) and close(). ledger: (load, save) usage-file helpers. order: {"plan": [ids], ...}
        a per-task preference that goes in front of the saved order."""
        self.entries, self.makers, self.os, self.ledger, self.budget, self.order = entries, makers, os_name, ledger, budget, order or {}
        self.events = events  # path of the dashboard's event log (optional)
        self.live = {}  # id -> the session of a provider that keeps a process
        self.last = None  # {"id", "model", "tried"}: who answered the last request

    def plan(self, task, image):
        """The entries to try, in order: per-task preference first, then saved order; failed ones last."""
        saved = list(self.entries)
        prefer = [i for i in self.order.get(task, []) if any(e["id"] == i for e in saved)]
        ordered = [e for i in prefer for e in saved if e["id"] == i] + [e for e in saved if e["id"] not in prefer]
        ok = [e for e in ordered if usable(e, self.os, task, image)[0]]
        now = time.monotonic()
        return [e for e in ok if _cool.get(e["id"], 0) <= now] + [e for e in ok if _cool.get(e["id"], 0) > now]

    def skipped(self, task, image):
        return {e["id"]: usable(e, self.os, task, image)[1] for e in self.entries if not usable(e, self.os, task, image)[0]}

    def turn(self, prompt, image=None, task="chat"):
        self.turns += 1
        todo = self.plan(task, image)
        if not todo:
            why = "; ".join(f"{k}: {v}" for k, v in self.skipped(task, image).items()) or "no provider connected"
            raise ProviderError(f"No provider can answer this ({why}). Add one in Setup.", -1)
        deadline = time.monotonic() + self.budget
        last, tried, errors = None, [], []
        for i, e in enumerate(todo):
            left = deadline - time.monotonic()
            if i and left < 8:
                break
            started = time.monotonic()
            try:
                answer, tin, tout = self._call(e, prompt, image, task, max(8, left))
            except ProviderError as x:
                last = x
                tried.append(e["id"])
                errors.append({"id": e["id"], "error": str(x)[:100]})
                self._failed(e["id"], x, i < len(todo) - 1, (time.monotonic() - started) * 1000)
                if x.status not in RETRYABLE and x.status != -1:
                    raise  # a bad request: no other provider would accept it either
                continue
            except (RuntimeError, ValueError, OSError) as x:  # a CLI session that died or hung
                last = ProviderError(str(x)[:160] or type(x).__name__, 0)
                tried.append(e["id"])
                errors.append({"id": e["id"], "error": str(last)[:100]})
                self._failed(e["id"], last, i < len(todo) - 1, (time.monotonic() - started) * 1000)
                self._drop(e["id"])
                continue
            ms = (time.monotonic() - started) * 1000
            self.last = {"id": e["id"], "model": e.get("model") or SPECS[e["id"]].get("model", ""), "tried": tried, "errors": errors}
            if self.ledger:
                record(e["id"], True, ms, tin, tout, fallback=bool(tried), load=self.ledger[0], save=self.ledger[1])
            log_event(self.events, id=e["id"], model=self.last["model"], ok=1, ms=int(ms), i=int(tin or 0), o=int(tout or 0), task=task, fb=int(bool(tried)))
            _cool.pop(e["id"], None)
            return answer
        raise last or ProviderError("No provider answered", 0)

    def _failed(self, pid, x, more, ms):
        secs = COOLDOWN.get(x.status, 20)
        _cool[pid] = time.monotonic() + secs
        if self.ledger:
            record(pid, False, ms, error=str(x), load=self.ledger[0], save=self.ledger[1], cool=secs)
        log_event(self.events, id=pid, ok=0, ms=int(ms), cls=error_class(x.status), status=x.status, msg=re.sub(r"\s+", " ", str(x))[:120])

    def _call(self, entry, prompt, image, task, timeout):
        pid = entry["id"]
        if pid == "openrouter":
            return openrouter_call(entry, prompt, image, timeout)
        if pid == "cohere":
            return cohere_call(entry, prompt, image, timeout)
        s = self.live.get(pid)
        if s is None:
            s = self.live[pid] = self.makers[pid](entry)
        out = s.turn(prompt, image, task)
        if isinstance(out, tuple):  # (answer, tokens_in, tokens_out) from makers that know their usage
            return out
        return out, 0, 0

    def _drop(self, pid):
        s = self.live.pop(pid, None)
        if s:
            with contextlib.suppress(Exception):
                s.close()

    def close(self):
        for pid in list(self.live):
            self._drop(pid)


# ---------- HTTPS providers ----------

def _post(url, headers, body, timeout):
    """One JSON POST held to one deadline. Returns (status, text). Network trouble is ProviderError status 0."""
    import socket, urllib.error, urllib.request
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", **headers})
    out = {}

    def work():
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                out["resp"], out["res"] = r, (r.status, r.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as e:
            out["resp"] = e
            try:
                out["res"] = (e.code, e.read(4000).decode("utf-8", "replace"))
            except (OSError, ValueError, TimeoutError):
                out["res"] = (e.code, "")
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, ValueError) as e:
            out["err"] = type(e).__name__

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(timeout)
    if t.is_alive():
        with contextlib.suppress(Exception):
            out["resp"].close()
        if "res" in out:
            return out["res"]
        raise ProviderError("no answer in time", 0)
    if "err" in out:
        raise ProviderError(f"unreachable ({out['err']})", 0)
    return out["res"]


def _reason(text):
    """The short reason a provider gives, never the raw body."""
    try:
        d = json.loads(text)
        m = d.get("error", {}).get("message") if isinstance(d.get("error"), dict) else d.get("message") or d.get("error")
        return re.sub(r"\s+", " ", str(m))[:140]
    except (ValueError, AttributeError):
        return "request failed"


def _image_url(image):
    return f"data:{image['mime']};base64,{image['data']}"


def openrouter_call(entry, prompt, image, timeout):
    """OpenAI-style chat completion (openrouter.ai/api/v1/chat/completions). The key is only in a header."""
    content = prompt if not image else [{"type": "text", "text": prompt}, {"type": "image_url", "image_url": {"url": _image_url(image)}}]
    status, text = _post("https://openrouter.ai/api/v1/chat/completions", {"Authorization": "Bearer " + entry["key"]},
                         {"model": entry.get("model") or SPECS["openrouter"]["model"], "messages": [{"role": "user", "content": content}]},
                         timeout)
    return _parse_openrouter(status, text)


def _parse_openrouter(status, text):
    if status != 200:
        raise ProviderError(f"OpenRouter {status}: {_reason(text)}", status)
    try:
        d = json.loads(text)
    except ValueError:
        raise ProviderError("OpenRouter sent something unreadable", 0)
    if isinstance(d.get("error"), dict):  # an error can come inside a 200 answer
        raise ProviderError(f"OpenRouter: {_reason(text)}", int(d["error"].get("code") or 0) if str(d["error"].get("code", "")).isdigit() else 0)
    answer = (((d.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    if not answer:
        raise ProviderError("OpenRouter returned no text", 204)
    u = d.get("usage") or {}
    return answer, u.get("prompt_tokens", 0), u.get("completion_tokens", 0)


def cohere_call(entry, prompt, image, timeout):
    """Cohere v2 chat (api.cohere.com/v2/chat). A screenshot needs one of its vision models."""
    spec = SPECS["cohere"]
    model = entry.get("model") or (spec["vision_model"] if image else spec["model"])
    content = prompt if not image else [{"type": "text", "text": prompt}, {"type": "image_url", "image_url": {"url": _image_url(image)}}]
    status, text = _post("https://api.cohere.com/v2/chat", {"Authorization": "Bearer " + entry["key"], "X-Client-Name": "dom"},
                         {"model": model, "messages": [{"role": "user", "content": content}]}, timeout)
    return _parse_cohere(status, text)


def _parse_cohere(status, text):
    if status != 200:
        raise ProviderError(f"Cohere {status}: {_reason(text)}", status)
    try:
        d = json.loads(text)
    except ValueError:
        raise ProviderError("Cohere sent something unreadable", 0)
    parts = (d.get("message") or {}).get("content") or []
    answer = "".join(p.get("text", "") for p in parts if isinstance(p, dict) and p.get("type") == "text").strip()
    if not answer:
        raise ProviderError("Cohere returned no text", 204)
    t = (d.get("usage") or {}).get("tokens") or {}
    return answer, t.get("input_tokens", 0), t.get("output_tokens", 0)


def openrouter_credit(key, timeout=10):
    """GET /api/v1/key: real spend and the limit left, for the dashboard. None when it cannot be read."""
    import urllib.request
    try:
        req = urllib.request.Request("https://openrouter.ai/api/v1/key", headers={"Authorization": "Bearer " + key})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.loads(r.read()).get("data", {})
        return {k: d.get(k) for k in ("usage", "usage_daily", "limit", "limit_remaining", "is_free_tier")}
    except Exception:
        return None


# ---------- selftest (no network) ----------

def selftest():
    import tempfile
    store = {"day": "d1", "reset_at": 0}
    load = lambda: store
    save = lambda d: store.update(d)
    calls = []

    class Fake:
        def __init__(self, behave): self.behave = behave
        def turn(self, prompt, image=None, task="chat"):
            calls.append(self.behave)
            if self.behave == "ok": return "hello", 3, 4
            if self.behave == "quota": raise ProviderError("quota", 429)
            if self.behave == "bad": raise ProviderError("bad request", 400)
            if self.behave == "dead": raise RuntimeError("stopped")
        def close(self): pass

    makers = {i: (lambda e: Fake(e["model"])) for i in ("agy", "claude", "codex", "gemini")}
    E = lambda i, model="ok", **kw: {"id": i, "model": model, "key": "k", **kw}
    # capability and key filters
    assert usable({"id": "agy"}, "linux", "chat", False)[0]
    assert not usable({"id": "agy"}, "darwin", "chat", False)[0]            # CLI: Linux only
    assert not usable({"id": "agy"}, "linux", "plan", True)[0]             # a screenshot needs vision
    assert usable({"id": "cohere", "key": "k"}, "linux", "plan", True)[0]   # Cohere has a vision model
    assert not usable({"id": "gemini"}, "linux", "chat", False)[0]          # no key
    assert not usable({"id": "agy", "enabled": False}, "linux", "chat", False)[0]
    assert not usable({"id": "openrouter", "key": "k"}, "linux", "voice", False)[0]  # voice is Gemini only
    # first working provider answers; a failing one is skipped and noted
    r = Router([E("gemini", "quota"), E("claude", "ok")], makers, ledger=(load, save))
    assert r.turn("hi") == "hello" and r.last["id"] == "claude" and r.last["tried"] == ["gemini"], r.last
    assert store["prov"]["gemini"]["err"] == 1 and store["prov"]["claude"]["fallback"] == 1 and store["prov"]["claude"]["in"] == 3
    # the failed one goes last next time, so the working one is asked first (no wasted call)
    calls.clear()
    assert r.turn("again") == "hello" and calls == ["ok"], calls
    # a bad request is not retried elsewhere
    _cool.clear()
    r2 = Router([E("gemini", "bad"), E("claude", "ok")], makers)
    try: r2.turn("x"); raise AssertionError("must raise")
    except ProviderError as x: assert x.status == 400
    _cool.clear()
    # a session that dies is dropped and the next provider answers
    r3 = Router([E("claude", "dead"), E("gemini", "ok")], makers)
    assert r3.turn("x") == "hello" and "claude" not in r3.live
    # nothing usable: a clear message, not a crash
    try: Router([E("agy")], makers, os_name="win32").turn("x"); raise AssertionError("must raise")
    except ProviderError as x: assert x.status == -1 and "Linux only" in str(x)
    _cool.clear()
    # per-task preference goes in front
    r4 = Router([E("claude"), E("gemini")], makers, order={"plan": ["gemini"]})
    assert [e["id"] for e in r4.plan("plan", None)] == ["gemini", "claude"]
    assert [e["id"] for e in r4.plan("chat", None)] == ["claude", "gemini"]
    # the HTTP answers are read the way the providers document them
    assert _parse_openrouter(200, json.dumps({"choices": [{"message": {"content": " yo "}}], "usage": {"prompt_tokens": 5, "completion_tokens": 2}})) == ("yo", 5, 2)
    assert _parse_cohere(200, json.dumps({"message": {"content": [{"type": "text", "text": "hey"}]}, "usage": {"tokens": {"input_tokens": 7, "output_tokens": 1}}})) == ("hey", 7, 1)
    for fn, status in ((_parse_openrouter, 402), (_parse_cohere, 429)):
        try: fn(status, json.dumps({"message": "Rate limited", "error": {"message": "Rate limited"}})); raise AssertionError
        except ProviderError as x: assert x.status == status and "Rate limited" in str(x)
    try: _parse_cohere(200, "{}"); raise AssertionError
    except ProviderError as x: assert x.status == 204
    # the dashboard reads the ledger
    dash = dashboard(load, [E("gemini"), E("claude")])
    row = {p["id"]: p for p in dash["providers"]}
    assert row["claude"]["total"]["n"] == 2 and row["gemini"]["total"]["err"] >= 1 and row["gemini"]["cooling_secs"] >= 0
    assert "key" not in json.dumps(dash)
    # the event log: one line per attempt, no prompt text, and it stays bounded
    ev = tempfile.mktemp(suffix=".jsonl")
    _cool.clear()
    r5 = Router([E("gemini", "quota"), E("claude", "ok")], makers, ledger=(load, save), events=ev)
    r5.turn("secret prompt")
    rows = [json.loads(l) for l in open(ev)]
    assert [(x["id"], x["ok"]) for x in rows] == [("gemini", 0), ("claude", 1)] and rows[0]["cls"] == "quota" and rows[1]["fb"] == 1
    assert "secret" not in open(ev).read() and oct(os.stat(ev).st_mode & 0o777) == "0o600"
    for _ in range(5000): log_event(ev, id="x", ok=1, ms=1, pad="y" * 40)
    assert os.path.getsize(ev) < EVENTS_MAX * 1.1
    os.remove(ev)
    print("selftest ok")


def bench():
    """What the cooldown saves: 20 requests while the first provider is out of quota (fake 0.3 s failure, 0.5 s answer).
    'naive' always asks the saved order first; the Router sends the failed provider to the back for a while."""
    class P:
        def __init__(self, ok, secs): self.ok, self.secs = ok, secs
        def turn(self, prompt, image=None, task="chat"):
            time.sleep(self.secs)
            if not self.ok: raise ProviderError("quota", 429)
            return "ok", 1, 1
        def close(self): pass
    makers = {"gemini": lambda e: P(False, 0.3), "claude": lambda e: P(True, 0.5)}
    entries = [{"id": "gemini", "key": "k"}, {"id": "claude", "key": "k"}]
    t = time.monotonic()
    for _ in range(20):  # naive: no memory of the failure
        _cool.clear()
        Router(entries, makers).turn("x")
    naive = time.monotonic() - t
    _cool.clear()
    r = Router(entries, makers)
    t = time.monotonic()
    for _ in range(20):
        r.turn("x")
    smart = time.monotonic() - t
    print(json.dumps({"requests": 20, "naive_s": round(naive, 1), "router_s": round(smart, 1), "saved_pct": round(100 * (1 - smart / naive))}))


if __name__ == "__main__":
    import sys
    selftest() if sys.argv[1:] == ["selftest"] else bench() if sys.argv[1:] == ["bench"] else print(__doc__)
