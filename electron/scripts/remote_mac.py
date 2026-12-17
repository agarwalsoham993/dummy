"""macOS backend for remote.py: the same commands, posted as CGEvents (Quartz) through ctypes. No packages.

Needs the Accessibility permission for Dom (System Settings > Privacy & Security > Accessibility). Without it macOS drops
posted events silently, so connect() checks AXIsProcessTrusted first and answers with a plain error instead.
CGEvent positions are in points, not pixels: on a Retina screen the 0-1000 scale is applied to the size in points, which is
the same fraction of the (pixel) screenshot.

remote_mac.py selftest   pure parts everywhere; on a Mac also the framework calls and building (not posting) events
"""
import ctypes
import sys
import time

# macOS virtual key codes (Carbon HIToolbox/Events.h), under the names remote.py's protocol uses
KEYCODES = {"Tab": 48, "Return": 36, "Enter": 36, "Escape": 53, "BackSpace": 51, "Delete": 117, "Up": 126, "Down": 125,
            "Left": 123, "Right": 124, "Home": 115, "End": 119, "Page_Up": 116, "Page_Down": 121, "space": 49}
# the shortcut keys remote.py's CHORD_CHARS lists (ANSI layout key codes) and the modifier flags of a CGEvent
CHORD_CODES = {"f": 3, "r": 15, "t": 17, "z": 6, "=": 24, "-": 27, "[": 33, "]": 30}
MOD_FLAGS = {"cmd": 0x100000, "shift": 0x20000, "ctrl": 0x40000, "alt": 0x80000}
NOT_ALLOWED = "Allow Accessibility for Dom in System Settings > Privacy & Security > Accessibility, then try again."
LINES_PER_STEP = 3  # one wheel detent


def scale(n, size, origin=0.0):
    """0..1000 -> a point inside a display of `size` points whose left/top edge is `origin`, clamped to it."""
    return origin + max(0.0, min(size - 1.0, float(n) * size / 1000.0))


class CGPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


class CGRect(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double), ("w", ctypes.c_double), ("h", ctypes.c_double)]


def load():
    """The few framework functions, with their C types (a wrong type here would crash, so each is spelled out)."""
    fw = "/System/Library/Frameworks/%s.framework/%s"
    cg, ax, cf = (ctypes.CDLL(fw % (n, n)) for n in ("CoreGraphics", "ApplicationServices", "CoreFoundation"))
    vp, u32, u16 = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint16
    sig = {
        "CGMainDisplayID": ([], u32), "CGDisplayBounds": ([u32], CGRect),
        "CGEventCreateMouseEvent": ([vp, u32, CGPoint, u32], vp), "CGEventCreateKeyboardEvent": ([vp, u16, ctypes.c_bool], vp),
        "CGEventCreateScrollWheelEvent2": ([vp, u32, u32, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32], vp),
        "CGEventKeyboardSetUnicodeString": ([vp, ctypes.c_ulong, ctypes.POINTER(u16)], None),
        "CGEventKeyboardGetUnicodeString": ([vp, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(u16)], None),
        "CGEventSetFlags": ([vp, ctypes.c_uint64], None), "CGEventSetIntegerValueField": ([vp, u32, ctypes.c_int64], None),
        "CGEventGetLocation": ([vp], CGPoint), "CGEventGetType": ([vp], u32), "CGEventPost": ([u32, vp], None),
    }
    api = {}
    for name, (args, res) in sig.items():
        f = getattr(cg, name)
        f.argtypes, f.restype = args, res
        api[name] = f
    ax.AXIsProcessTrusted.restype = ctypes.c_bool
    cf.CFRelease.argtypes = [ctypes.c_void_p]
    api["AXIsProcessTrusted"], api["CFRelease"] = ax.AXIsProcessTrusted, cf.CFRelease
    return api


class Mac:
    """What remote.py's loop needs: size, move/button/wheel/key/type. `api` is injectable so a test can use a fake."""

    def __init__(self, api, display=None):
        self.api = api
        r = display or api["CGDisplayBounds"](api["CGMainDisplayID"]())
        self.x0, self.y0, self.w, self.h = r.x, r.y, r.w, r.h  # points
        self.keys = KEYCODES

    @property
    def size(self):
        return [int(self.w), int(self.h)]

    def _post(self, ev):
        if not ev:
            raise RuntimeError("macOS refused to create the event")
        try:
            self.api["CGEventPost"](0, ev)  # kCGHIDEventTap
        finally:
            self.api["CFRelease"](ev)

    def _mouse(self, kind, p):
        ev = self.api["CGEventCreateMouseEvent"](None, kind, p, 0)
        if ev:
            self.api["CGEventSetIntegerValueField"](ev, 1, 1)  # kCGMouseEventClickState: a single click
        self._post(ev)

    def point(self, x, y):
        return CGPoint(scale(x, self.w, self.x0), scale(y, self.h, self.y0))

    def move(self, x, y):
        self._mouse(5, self.point(x, y))  # kCGEventMouseMoved

    def click(self, x, y):
        p = self.point(x, y)  # the pointer was already moved (and given a moment) by the command loop, which checks for a cancel after that
        self._mouse(1, p)  # left down
        self._mouse(2, p)  # left up

    def wheel(self, direction):
        """One detent; direction 1 scrolls down (content moves up), like the portal's discrete axis step."""
        self._post(self.api["CGEventCreateScrollWheelEvent2"](None, 1, 1, -direction * LINES_PER_STEP, 0, 0))  # units: lines

    def _key(self, code, down, text=None, flags=0):
        raw = text.encode("utf-16-le") if text is not None else b""  # encoded first: a failure here has no event to leak
        ev = self.api["CGEventCreateKeyboardEvent"](None, code, down)
        try:
            if ev:
                self.api["CGEventSetFlags"](ev, flags)  # a modifier the user happens to hold must not turn typing into shortcuts
                if text is not None:
                    units = (ctypes.c_uint16 * (len(raw) // 2)).from_buffer_copy(raw)
                    self.api["CGEventKeyboardSetUnicodeString"](ev, len(units), units)
        except BaseException:
            if ev:
                self.api["CFRelease"](ev)
            raise
        self._post(ev)

    def key(self, name):
        self._key(KEYCODES[name], True)
        self._key(KEYCODES[name], False)

    def chord(self, mods, name):
        """A shortcut: the key goes down and up with the modifiers set as flags (nothing is left held)."""
        flags = 0
        for m in mods:
            flags |= MOD_FLAGS[m]
        code = KEYCODES[name] if name in KEYCODES else CHORD_CODES[name]
        self._key(code, True, flags=flags)
        self._key(code, False, flags=flags)

    def type(self, text, cancelled=lambda: False, pause=0.004):
        """One character at a time, as Unicode (so any layout and language works). Returns how many were typed."""
        typed = 0
        for ch in text:
            if cancelled():
                break
            if ch in "\n\t":
                self.key("Return" if ch == "\n" else "Tab")
            else:
                self._key(0, True, ch)
                self._key(0, False, ch)
            typed += 1
            time.sleep(pause)
        return typed


def connect(api=None):
    """(backend, None), or (None, why not)."""
    try:
        api = api or load()
        if not api["AXIsProcessTrusted"]():
            return None, NOT_ALLOWED
        return Mac(api), None
    except Exception as e:
        return None, f"Screen control not started: {type(e).__name__}: {e}"


def selftest():
    assert scale(500, 1440) == 720 and scale(1000, 900) == 899 and scale(-5, 100) == 0 and scale(0, 100, 1920) == 1920
    # a second display placed to the right keeps its own origin; the Retina main display is addressed in points
    class D:  # fake display: points, like CGDisplayBounds
        def __init__(s, x, y, w, h): s.x, s.y, s.w, s.h = x, y, w, h
    retina = Mac(None, D(0, 0, 1440, 900))
    p = retina.point(500, 500)
    assert (p.x, p.y) == (720, 450) and retina.size == [1440, 900]
    # the screenshot of that display is 2880x1800 pixels: the same fraction lands on pixel (1440, 900)
    assert p.x * 2 == 1440 and p.y * 2 == 900
    right = Mac(None, D(1440, 0, 1920, 1080))
    assert right.point(0, 1000).x == 1440 and right.point(1000, 1000).y == 1079
    # Accessibility missing: connect() refuses with the plain "where to allow it" text and never hands back a backend that would silently post nothing
    untrusted = {"AXIsProcessTrusted": lambda: False}
    assert connect(untrusted) == (None, NOT_ALLOWED) and "System Settings" in NOT_ALLOWED and "Accessibility" in NOT_ALLOWED
    assert connect({"AXIsProcessTrusted": lambda: (_ for _ in ()).throw(OSError("no framework"))})[0] is None  # a broken framework load is an error text, not a crash
    from remote import KEYS, MODS, CHORD_CHARS
    assert set(KEYCODES) == set(KEYS), "remote.py and the Mac backend must know the same key names"
    assert set(CHORD_CODES) == set(CHORD_CHARS) and set(MOD_FLAGS) == set(MODS), "shortcut keys and modifiers must match remote.py"
    # a shortcut posts the key down and up with the modifier flags set, and releases every event it made
    log = []
    fake = {"CGEventCreateKeyboardEvent": lambda _s, code, down: (code, down), "CGEventSetFlags": lambda ev, f: log.append(("flags", ev, f)),
            "CGEventPost": lambda _t, ev: log.append(("post", ev)), "CFRelease": lambda ev: log.append(("free", ev))}
    Mac(fake, D(0, 0, 100, 100)).chord(["cmd", "shift"], "=")
    assert log[0] == ("flags", (24, True), 0x120000) and ("post", (24, True)) in log and ("post", (24, False)) in log, log
    assert sum(1 for e in log if e[0] == "free") == 2, log
    log.clear()
    Mac(fake, D(0, 0, 100, 100)).chord(["ctrl"], "Tab")
    assert log[0] == ("flags", (48, True), 0x40000), log
    if sys.platform != "darwin":
        print("remote_mac selftest ok (pure parts; the framework calls run on a Mac)")
        return
    api = load()
    trusted = api["AXIsProcessTrusted"]()
    assert isinstance(trusted, bool)
    backend, why = connect(api)
    assert (backend is None and why == NOT_ALLOWED) if not trusted else backend is not None, (trusted, why)
    print(f"Accessibility trusted for this process: {trusted}" + ("" if trusted else f" -> {why}"))
    m = Mac(api)  # real main display: the size is in points
    assert m.w > 0 and m.h > 0, m.size
    # events are built and read back, never posted
    ev = api["CGEventCreateMouseEvent"](None, 1, m.point(250, 750), 0)
    got = api["CGEventGetLocation"](ev)
    assert api["CGEventGetType"](ev) == 1 and abs(got.x - scale(250, m.w)) < 1e-6 and abs(got.y - scale(750, m.h)) < 1e-6, (got.x, got.y)
    api["CFRelease"](ev)
    for text in ("a", "é", "😀"):
        ev = api["CGEventCreateKeyboardEvent"](None, 0, True)
        units = (ctypes.c_uint16 * 2)(*[int.from_bytes(text.encode("utf-16-le")[i:i + 2], "little") for i in range(0, len(text.encode("utf-16-le")), 2)])
        api["CGEventKeyboardSetUnicodeString"](ev, len(text.encode("utf-16-le")) // 2, units)
        out, n = (ctypes.c_uint16 * 4)(), ctypes.c_ulong()
        api["CGEventKeyboardGetUnicodeString"](ev, 4, ctypes.byref(n), out)
        assert bytes(memoryview(out).cast("B")[:n.value * 2]).decode("utf-16-le") == text, text
        api["CFRelease"](ev)
    ev = api["CGEventCreateScrollWheelEvent2"](None, 1, 1, -3, 0, 0)
    assert ev and api["CGEventGetType"](ev) == 22  # kCGEventScrollWheel
    api["CFRelease"](ev)
    print("remote_mac selftest ok (real CoreGraphics: events built and read back, none posted)")


if __name__ == "__main__":
    import os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    selftest() if sys.argv[1:] == ["selftest"] else sys.exit(__doc__)
