#!/usr/bin/env sh
# One-time setup, run with sudo. Ubuntu 24.04+ blocks the user namespaces Chromium's sandbox needs unless an
# AppArmor profile allows them for that binary (the same kind of profile Ubuntu ships for Chrome and VS Code).
# This keeps the sandbox on; it does not use --no-sandbox. Re-run it if you move the project folder.
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo: sudo sh $0"; exit 1; }
ELECTRON_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
BIN="$(realpath "$ELECTRON_DIR/node_modules/electron/dist/electron")"
# one profile per copy of Electron (the dev checkout and the installed app can both be allowed), named by the path
ID="$(printf %s "$BIN" | cksum | cut -d' ' -f1)"
PROFILE="/etc/apparmor.d/desktop-companion-$ID"
cat > "$PROFILE" <<EOF
abi <abi/4.0>,
include <tunables/global>

profile desktop-companion-$ID "$BIN" flags=(unconfined) {
  userns,

  include if exists <local/desktop-companion>
}
EOF
apparmor_parser -r "$PROFILE"
echo "Allowed the sandbox for $BIN"
