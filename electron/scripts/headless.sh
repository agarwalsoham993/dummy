#!/bin/sh
# Runs a command on a virtual screen, so the tests never put windows on the real desktop.
# On Linux without xvfb-run it stops instead of quietly using your desktop (install it: sudo apt install xvfb).
# ALLOW_REAL_DISPLAY=1 runs on the real screen anyway. macOS and Windows have no virtual screen: there the test
# the test windows are created hidden, except the one browser pane that must be shown to render (it is closed again).
if [ -z "${NO_XVFB:-}" ] && command -v xvfb-run >/dev/null 2>&1; then exec xvfb-run -a "$@"; fi
if [ "$(uname -s)" = "Linux" ] && [ -z "${ALLOW_REAL_DISPLAY:-}" ]; then
  echo "headless.sh: xvfb-run is not installed (sudo apt install xvfb), so the tests would open windows on your desktop. Set ALLOW_REAL_DISPLAY=1 to run them there anyway." >&2
  exit 1
fi
exec "$@"
