#!/bin/sh
# The test runner must not be able to reach the real screen, whatever the desktop is. No window is opened by this check.
# Run: sh scripts/headless-smoke.sh
[ "$(uname -s)" = "Linux" ] || { echo "skipped: Linux only"; exit 0; }
cd "$(dirname "$0")" || exit 1
real="${DISPLAY:-none}"
out=$(WAYLAND_DISPLAY=wayland-0 XDG_SESSION_TYPE=wayland sh headless.sh sh -c 'echo "${WAYLAND_DISPLAY:-unset} $XDG_SESSION_TYPE $DISPLAY ${DBUS_SESSION_BUS_ADDRESS:-unset}"')
set -- $out
[ "$1" = unset ] && [ "$2" = x11 ] && [ "$3" != "$real" ] && [ -n "$3" ] && [ "$4" = unset ] || { echo "FAIL the real desktop is reachable from a test: $out"; exit 1; }
echo "  ok   tests cannot reach the real screen ($out)"
# no script may start Electron on its own: every test goes through headless.sh
bad=$(grep -E '"(test|bench|smoke)[^"]*":' ../package.json | grep -E '(&& |: ")electron ' || true)
[ -z "$bad" ] || { echo "FAIL these scripts start Electron without headless.sh:"; echo "$bad"; exit 1; }
echo "  ok   every test script starts Electron through headless.sh"
