"""Test helper: click an app's menu-bar icon and then one item of the menu it opens, with real mouse clicks.
mac-menubar.py <pid> <item title>    prints the menu's titles as JSON; exit 1 and a reason when the icon, menu or item is not there.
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


mac, why = m.connect()
if not mac:
    sys.exit(why)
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
