#!/usr/bin/env python3
"""The macOS counterpart of brain.py's bwrap sandbox: `sandbox-exec` with a generated profile.

What the process gets: its own private HOME (a folder under Dom's cache), network, and nothing else of yours.
  - writes: only that home, /private/tmp and /private/var/folders (temp), and the terminal devices
  - reads of your home folder: denied, except that private home, the program's own folder and, if listed, extra folders
    (names and sizes in your home stay visible, never contents). Everything outside your home (system, Homebrew) stays readable.
  - network, processes and the Keychain service stay open: the CLIs need them to sign in and answer.
It is weaker than bwrap: it hides files, it does not hide the process list or the Keychain's other entries.
Apple marks sandbox-exec deprecated but still ships and uses it; if a later macOS removes it, these backends stop with an error.

macbox.py selftest   on a Mac runs a fake CLI through the sandbox (writes inside work, outside is refused); elsewhere checks the profile text
"""
import os
import socket
import subprocess
import sys
import tempfile

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"


def _q(path):
    if "\n" in path or "\0" in path:
        raise ValueError("bad path")
    return '"' + os.path.realpath(path).replace("\\", "\\\\").replace('"', '\\"') + '"'  # the kernel matches real paths


def profile(home, reads=(), user_home=None):
    """SBPL text. Later rules win, so each deny is followed by the narrow allows."""
    user_home = user_home or os.path.expanduser("~")
    readable = [home, *reads]
    return "\n".join([
        "(version 1)", "(allow default)",
        "(deny file-write*)",
        f"(allow file-write* (subpath {_q(home)}) (subpath \"/private/tmp\") (subpath \"/private/var/folders\")"
        " (literal \"/dev/null\") (literal \"/dev/tty\") (regex #\"^/dev/(fd/[0-9]+|ttys[0-9]+)$\"))",
        f"(deny file-read* (subpath {_q(user_home)}))",
        f"(allow file-read-metadata (subpath {_q(user_home)}))",
        "(allow file-read* " + " ".join(f"(subpath {_q(p)})" for p in readable) + ")",
    ])


def prefix(home, programs=(), env=None, extra_reads=()):
    """argv that starts whatever follows inside the sandbox. programs: files or folders the CLI lives in (read-only).
    env: extra or replaced variables; nothing else of the caller's environment passes."""
    os.makedirs(home, mode=0o700, exist_ok=True)
    home = os.path.realpath(home)
    reads = [p if os.path.isdir(p) else os.path.dirname(os.path.realpath(p)) for p in programs if p] + list(extra_reads)
    tmp = os.path.join(home, "tmp")
    os.makedirs(tmp, exist_ok=True)
    variables = {"HOME": home, "TMPDIR": tmp, "PATH": PATH, **(env or {})}
    # cd first, outside the sandbox: the caller's folder (inside your home) is unreadable in there and the shells would complain
    return ["/bin/sh", "-c", 'cd "$1" && shift && exec "$@"', "sh", home, SANDBOX_EXEC, "-p", profile(home, reads),
            "/usr/bin/env", "-i", *[f"{k}={v}" for k, v in variables.items()]]


def selftest():
    p = profile("/tmp/h", ["/opt/x"], "/Users/u")
    assert '(deny file-write*)' in p and "/tmp/h" in p, p
    assert p.index("(deny file-read*") < p.index("(allow file-read* (subpath"), "allows must come after the deny"
    assert '\\"' in profile('/tmp/a"b', (), "/Users/u") and "\n" not in _q('/tmp/a b')
    try: _q("/tmp/a\nb"); raise AssertionError("must refuse a newline")
    except ValueError: pass
    if sys.platform != "darwin":
        print("macbox selftest ok (profile text only; the real sandbox runs on a Mac)")
        return
    user = os.path.realpath(os.path.expanduser("~"))
    with tempfile.TemporaryDirectory(dir=user) as outside, tempfile.TemporaryDirectory(dir=user) as base:
        home, tools = os.path.join(base, "home"), os.path.join(base, "tools")
        os.makedirs(tools)
        secret = os.path.join(outside, "secret.txt")
        open(secret, "w").write("private")
        cli = os.path.join(tools, "fake-cli")
        with open(cli, "w") as f:  # a fake CLI: reports what it may do, then echoes stdin like the real ones answer
            f.write(f"""#!/bin/sh
[ "$(pwd -P)" = "$HOME" ] && echo cwd-is-home
echo "$HOME" > "$HOME/inside.txt" && echo inside-write-ok
echo x > "$TMPDIR/t.txt" && echo tmp-write-ok
echo x > "{outside}/out.txt" 2>/dev/null && echo OUTSIDE-WRITE-LEAK || echo outside-write-refused
echo x > "{user}/.dom-macbox-probe" 2>/dev/null && echo HOME-WRITE-LEAK || echo home-write-refused
cat "{secret}" 2>/dev/null && echo READ-LEAK || echo home-read-refused
ls "{tools}" >/dev/null && echo own-folder-read-ok
[ -z "$SECRET_FROM_PARENT" ] && echo env-clean
/usr/bin/nc -z -w 3 127.0.0.1 "$PORT" && echo network-ok
read line; echo "got:$line"
""")
        os.chmod(cli, 0o755)
        srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(1)
        os.environ["SECRET_FROM_PARENT"] = "1"
        run = subprocess.run(prefix(home, [cli], {"PORT": str(srv.getsockname()[1])}) + [os.path.realpath(cli)],
                             input="hello\n", capture_output=True, text=True, timeout=60)
        srv.close()
        out = run.stdout.split()
        print(run.stdout, run.stderr)
        for want in ("inside-write-ok", "tmp-write-ok", "outside-write-refused", "home-write-refused", "home-read-refused",
                     "own-folder-read-ok", "cwd-is-home", "env-clean", "network-ok", "got:hello"):
            assert want in out, (want, run.stdout, run.stderr)
        assert not any("LEAK" in w for w in out) and "getcwd" not in run.stderr, (run.stdout, run.stderr)
        assert not os.path.exists(os.path.join(outside, "out.txt")) and not os.path.exists(os.path.join(user, ".dom-macbox-probe"))
        assert open(os.path.join(home, "inside.txt")).read().strip() == os.path.realpath(home)
    print("macbox selftest ok (real sandbox-exec)")


if __name__ == "__main__":
    selftest() if sys.argv[1:] == ["selftest"] else sys.exit(__doc__)
