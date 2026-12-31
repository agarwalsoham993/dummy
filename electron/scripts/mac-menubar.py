"""Test helper: what a Mac says about an app's windows and menu-bar icon, and real mouse clicks on them.
mac-menubar.py <pid> <item title>       clicks the menu-bar icon, then that item of its menu; prints the menu's titles as JSON; exit 1 and a reason when the icon, menu or item is not there
mac-menubar.py <pid> --names            every control of every window as JSON [[window, role, name], ...]: the names VoiceOver reads
mac-menubar.py <pid> --press <button>   clicks the button with that title in one of its windows; prints the windows' texts
macOS says where things are (Accessibility); the clicks are ordinary ones at those places. Needs the Accessibility permission."""
import ctypes as C
import json
import sys
import time

import remote_mac as m

fw = "/System/Library/Frameworks/%s.framework/%s"
ax, cf = (C.CDLL(fw % (n, n)) for n in ("ApplicationServices", "CoreFoundation"))
vp = C.c_void_p
for lib, name, args, res in [
    (cf, "CFStringCreateWithCString", [vp, C.c_char_p, C.c_uint32], vp), (cf, "CFStringGetCString", [vp, C.c_char_p, C.c_long, C.c_uint32], C.c_bool),
    (cf, "CFArrayGetCount", [vp], C.c_long), (cf, "CFArrayGetValueAtIndex", [vp, C.c_long], vp),
    (cf, "CFGetTypeID", [vp], C.c_ulong), (cf, "CFStringGetTypeID", [], C.c_ulong),
    (ax, "AXUIElementCreateApplication", [C.c_int32], vp), (ax, "AXUIElementSetMessagingTimeout", [vp, C.c_float], C.c_int32),
    (ax, "AXUIElementCopyAttributeValue", [vp, vp, C.POINTER(vp)], C.c_int32), (ax, "AXValueGetValue", [vp, C.c_uint32, vp], C.c_bool),
]:
    f = getattr(lib, name)
    f.argtypes, f.restype = args, res
UTF8 = 0x08000100


def attr(el, name):  # nothing is released: the process lives for seconds
    out = vp()
    err = ax.AXUIElementCopyAttributeValue(el, cf.CFStringCreateWithCString(None, name.encode(), UTF8), C.byref(out))
    return out.value if err == 0 else None


def text(el, name):
    v, buf = attr(el, name), C.create_string_buffer(500)
    return buf.value.decode() if v and cf.CFGetTypeID(v) == cf.CFStringGetTypeID() and cf.CFStringGetCString(v, buf, 500, UTF8) else ""


def children(el):
    a = attr(el, "AXChildren")
    return [cf.CFArrayGetValueAtIndex(a, i) for i in range(cf.CFArrayGetCount(a))] if a else []


def items(el, depth=4):  # the menu items under el
    for c in children(el) if depth else []:
        if text(c, "AXRole") == "AXMenuItem":
            yield c
        yield from items(c, depth - 1)


def click(mac, el):
    p, s = m.CGPoint(), m.CGPoint()  # a CGSize is two doubles too
    pos, size = attr(el, "AXPosition"), attr(el, "AXSize")
    if not (pos and size and ax.AXValueGetValue(pos, 1, C.byref(p)) and ax.AXValueGetValue(size, 2, C.byref(s)) and s.x and s.y):
        sys.exit("macOS gives no place on the screen for it")
    at = m.CGPoint(p.x + s.x / 2, p.y + s.y / 2)
    print(f"click at {at.x:.0f},{at.y:.0f} ({s.x:.0f}x{s.y:.0f})", file=sys.stderr)
    for kind in (5, 1, 2):  # move, down, up
        mac._mouse(kind, at)
        time.sleep(0.15)


CONTROLS = {"AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXPopUpButton", "AXRadioButton", "AXLink", "AXSlider", "AXMenuButton", "AXComboBox", "AXDisclosureTriangle"}
FRAME = {"AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton"}  # macOS's own window buttons


def walk(el, depth=60):
    yield el
    for c in children(el) if depth else []:
        yield from walk(c, depth - 1)


def name(el):  # as VoiceOver takes it: its own title, then its description, then the label that points at it
    label = attr(el, "AXTitleUIElement")
    return text(el, "AXTitle") or text(el, "AXDescription") or (label and (text(label, "AXValue") or text(label, "AXTitle"))) or ""


def windows(app):
    a = attr(app, "AXWindows")
    return [cf.CFArrayGetValueAtIndex(a, i) for i in range(cf.CFArrayGetCount(a))] if a else []


mac, why = m.connect()
if not mac:
    sys.exit(why)
if sys.argv[2] in ("--names", "--press"):
    app = ax.AXUIElementCreateApplication(int(sys.argv[1]))
    ax.AXUIElementSetMessagingTimeout(app, 5.0)
    if sys.argv[2] == "--press":
        els = [e for w in windows(app) for e in walk(w, 12)]
        print(json.dumps([t for e in els for t in [text(e, "AXValue") or text(e, "AXTitle")] if t]))
        hit = next((e for e in els if text(e, "AXRole") == "AXButton" and name(e).replace("\u2019", "'") == sys.argv[3]), None)
        if not hit:
            sys.exit("no such button")
        click(mac, hit)
        sys.exit(0)
    # Chromium builds this tree only when asked; VoiceOver asks by itself, this is the documented way for others (Electron)
    ax.AXUIElementSetAttributeValue.argtypes = [vp, vp, vp]
    ax.AXUIElementSetAttributeValue(app, cf.CFStringCreateWithCString(None, b"AXManualAccessibility", UTF8), vp.in_dll(cf, "kCFBooleanTrue"))
    time.sleep(4)
    print(json.dumps([[text(w, "AXTitle"), text(e, "AXRole"), name(e)] for w in windows(app) for e in walk(w) if text(e, "AXRole") in CONTROLS and text(e, "AXSubrole") not in FRAME]))
    sys.exit(0)
app = ax.AXUIElementCreateApplication(int(sys.argv[1]))
ax.AXUIElementSetMessagingTimeout(app, 5.0)
bar = attr(app, "AXExtrasMenuBar")
icons = children(bar) if bar else []
if len(icons) != 1:
    sys.exit(f"{len(icons)} menu-bar icons instead of one")
click(mac, icons[0])
found = []
for _ in range(20):
    time.sleep(0.25)
    found = [i for i in [*items(icons[0]), *items(app)] if attr(i, "AXPosition")]
    if any(text(i, "AXTitle") == sys.argv[2] for i in found):
        break
print(json.dumps([text(i, "AXTitle") for i in found]))
hit = next((i for i in found if text(i, "AXTitle") == sys.argv[2]), None)
if not hit:
    mac.key("Escape")
    sys.exit("the menu did not open, or has no such item")
click(mac, hit)
