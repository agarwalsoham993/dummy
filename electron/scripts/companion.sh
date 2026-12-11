#!/usr/bin/env sh
# Start the companion, or with --toggle-talk tell the running one to open its input.
# x11 backend: GNOME Wayland ignores always-on-top and window position for native windows.
ELECTRON_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
# Ubuntu blocks Chromium's sandbox until an AppArmor rule allows it: say how, instead of crashing.
BIN="$(realpath "$ELECTRON_DIR/node_modules/electron/dist/electron")"
ID="$(printf %s "$BIN" | cksum | cut -d' ' -f1)"
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] && [ ! -e "/etc/apparmor.d/desktop-companion-$ID" ] \
  && ! grep -qsF "\"$BIN\"" /etc/apparmor.d/desktop-companion; then  # the older single profile named its binary in quotes
  echo "One-time setup needed (Ubuntu blocks the app's sandbox). Run:"
  echo "  sudo sh $ELECTRON_DIR/scripts/allow-sandbox.sh"
  exit 1
fi
exec "$ELECTRON_DIR/node_modules/electron/dist/electron" "$ELECTRON_DIR/dist/companion.js" --ozone-platform=x11 "$@"
