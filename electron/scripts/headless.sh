#!/bin/sh
# Runs a command on a virtual screen, so the tests never put windows on the real desktop.
# xvfb-run alone is not enough on a Wayland desktop: it only replaces DISPLAY, and Electron prefers WAYLAND_DISPLAY, so the
# windows opened on the real screen anyway. The Wayland variables are removed and X11 is forced, so the only screen the
# command can reach is the virtual one. The session bus goes too: no portal, notification or tray of yours is reachable.
# On Linux without xvfb-run it stops instead of using your desktop (sudo apt install xvfb). ALLOW_REAL_DISPLAY=1 overrides.
# macOS and Windows have no virtual screen: there the windows are created hidden, except the browser pane, which must render.
if [ -z "${NO_XVFB:-}" ] && command -v xvfb-run >/dev/null 2>&1; then
  exec env -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u DBUS_SESSION_BUS_ADDRESS \
    XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 ELECTRON_OZONE_PLATFORM_HINT=x11 xvfb-run -a "$@"
fi
if [ "$(uname -s)" = "Linux" ] && [ -z "${ALLOW_REAL_DISPLAY:-}" ]; then
  echo "headless.sh: xvfb-run is not installed (sudo apt install xvfb), so the tests would open windows on your desktop. Set ALLOW_REAL_DISPLAY=1 to run them there anyway." >&2
  exit 1
fi
exec "$@"
