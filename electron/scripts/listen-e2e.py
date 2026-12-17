#!/usr/bin/env python3
"""The wake word end to end on a Mac, without a person: macOS `say` speaks the name, the audio goes to pii/listen.py on
fd 3 exactly as the app sends it, and the real Vosk model must report the name. (A real microphone is not part of this.)
Needs install-listener.sh to have run. Run: python3 -B scripts/listen-e2e.py"""
import json, os, subprocess, sys, tempfile, threading, wave

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.expanduser("~/.local/share/claude-companion/listen")
NAME = "computer"
if sys.platform != "darwin":
    sys.exit("this test uses macOS `say` and `afconvert`")
model = sorted(d for d in os.listdir(BASE) if d.startswith("vosk-model"))[0]
with tempfile.TemporaryDirectory() as t:
    subprocess.run(["say", "-o", t + "/s.aiff", "hey " + NAME], check=True)
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", t + "/s.aiff", t + "/s.wav"], check=True)
    with wave.open(t + "/s.wav") as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), w.getparams()
        speech = w.readframes(w.getnframes())
print(f"speech: {len(speech) / 32000:.1f} s")
silence = b"\0" * 32000  # 1 s each side
pcm = silence + speech + silence + silence
r, w = os.pipe()
p = subprocess.Popen([sys.executable, "-B", os.path.join(HERE, "..", "..", "pii", "listen.py"), "serve", "--names", NAME,
                      "--libs", BASE + "/libs", "--model", BASE + "/" + model, "--audio-fd", str(r)],
                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, pass_fds=(r,))
os.close(r)
watchdog = threading.Timer(120, p.kill)  # a missed wake must fail this test, not hang the runner; stopped when the test ends
watchdog.start()
first = json.loads(p.stdout.readline() or "{}")
assert first == {"ready": True}, first
def pump():  # a thread: after the wake the listener stops reading, and the writer must not block the test
    try:
        for i in range(0, len(pcm), 3200):
            os.write(w, pcm[i:i + 3200])
    except OSError:
        pass
threading.Thread(target=pump, daemon=True).start()
line = p.stdout.readline()
assert line, "the listener ended without hearing the name"
got = json.loads(line)
assert got == {"wake": NAME}, got
print("wake heard:", got)
p.stdin.write('{"quit": true}\n'); p.stdin.close()
try:
    assert p.wait(15) == 0, p.returncode
finally:
    watchdog.cancel()
print("listen-e2e ok")
