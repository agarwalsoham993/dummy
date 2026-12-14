#!/bin/sh
# Installs Dom on macOS or Linux. One line, no terminal needed afterwards:
#   curl -fsSL https://raw.githubusercontent.com/agarwalsoham993/dummy/companion-cross-platform/install.sh | sh
# Update: run the same line again. Remove it again:  curl -fsSL <same address> | sh -s -- --uninstall
#
# What it does: gets the code into ~/.clawd, installs its packages there, builds it, and adds Dom to your apps
# (Applications on a Mac, the app grid on Linux). Nothing is installed system-wide and nothing needs sudo, except one
# optional Ubuntu step it asks about. It does not start with your computer until you switch "Start when I sign in" on
# in the app's own panel.
#
# Settings for testing and forks: CLAWD_REPO (git address), CLAWD_REF (branch or tag), CLAWD_HOME (install folder).
set -eu
REPO=${CLAWD_REPO:-https://github.com/agarwalsoham993/dummy.git}
REF=${CLAWD_REF:-companion-cross-platform}
BASE=${CLAWD_HOME:-$HOME/.clawd}
APP=$BASE/app
EL=$APP/electron
OS=$(uname -s)
DESKTOP=${XDG_DATA_HOME:-$HOME/.local/share}/applications/dom.desktop
OLD_DESKTOP=${XDG_DATA_HOME:-$HOME/.local/share}/applications/clawd.desktop  # the name before it was Dom
AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/desktop-companion.desktop
BUNDLE=$HOME/Applications/Dom.app
OLD_BUNDLE=$HOME/Applications/Clawd.app

say() { printf '%s\n' "$*"; }
die() { printf 'Dom install: %s\n' "$*" >&2; exit 1; }

# a Mac's Terminal often lacks Homebrew on its PATH (Apple Silicon: /opt/homebrew, Intel: /usr/local)
if [ "$OS" = Darwin ]; then for d in /usr/local/bin /opt/homebrew/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done; export PATH; fi

if [ "${1:-}" = "--uninstall" ]; then
  # Mac: drop the "Start when I sign in" login item first (best effort; it needs the app's name, so before the app is deleted)
  [ "$OS" = Darwin ] && osascript -e 'tell application "System Events" to delete login item "Dom"' >/dev/null 2>&1 || true
  rm -f "$DESKTOP" "$OLD_DESKTOP" "$AUTOSTART"
  rm -rf "$BUNDLE" "$OLD_BUNDLE" "$APP"
  say "Dom is removed. Your chats, notes and settings are kept (Linux: ~/.local/share/claude-companion and ~/.config/electron; Mac: ~/Library/Application Support/clawd)."
  exit 0
fi
case "$OS" in Linux | Darwin) ;; *) die "this script is for macOS and Linux. On Windows use install.ps1." ;; esac

# ---- what must already be there: git, Node 20+, Python 3.9+ (a Mac with Homebrew gets them added) ----
have_node() { command -v node >/dev/null 2>&1 && node -e 'process.exit(process.versions.node.split(".")[0] < 20 ? 1 : 0)'; }
# on a Mac without the Xcode command line tools, /usr/bin/python3 is a stub that opens an install dialog: do not run it
real_py() { [ "$OS" != Darwin ] || [ "$(command -v python3)" != /usr/bin/python3 ] || xcode-select -p >/dev/null 2>&1; }
have_py() { command -v python3 >/dev/null 2>&1 && real_py && python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))'; }
missing=""
command -v git >/dev/null 2>&1 || missing="$missing git"
have_node || missing="$missing node"
have_py || missing="$missing python3"
if [ -n "$missing" ] && [ "$OS" = Darwin ] && command -v brew >/dev/null 2>&1; then
  say "Adding with Homebrew:$missing"
  # shellcheck disable=SC2086
  brew install $(printf '%s' "$missing" | sed 's/python3/python/') || true
  missing=""; command -v git >/dev/null 2>&1 || missing="$missing git"; have_node || missing="$missing node"; have_py || missing="$missing python3"
fi
if [ -n "$missing" ]; then
  say "Dom needs these first:$missing"
  if [ "$OS" = Darwin ]; then say "Install Homebrew from https://brew.sh (or, for Python only, run: xcode-select --install), then run this line again."
  else say "For example:  sudo apt install git nodejs npm python3   (Node must be version 20 or newer: https://nodejs.org)"; fi
  exit 1
fi

# ---- code and packages ----
mkdir -p "$BASE"
if [ -d "$APP/.git" ]; then
  say "Updating Dom…"
  git -C "$APP" fetch --quiet --depth 1 origin "$REF" || die "could not fetch $REF"
  git -C "$APP" checkout --quiet --force FETCH_HEAD
else
  say "Getting Dom…"
  rm -rf "$APP"
  git clone --quiet --depth 1 --branch "$REF" "$REPO" "$APP"
fi
say "Installing packages (a few minutes the first time)…"
cd "$EL"
npm ci --ignore-scripts --no-audit --no-fund --prefer-offline --loglevel=error  # scripts off: the terminal feature's native module is not needed here
node node_modules/electron/install.js                                           # …but Electron itself needs its one download step
npm run --silent build
command -v python3 > "$EL/.python"

# ---- Dom as an app ----
rm -f "$OLD_DESKTOP"; rm -rf "$OLD_BUNDLE"
ICON=$EL/mascot/dom-icon.png
if [ "$OS" = Linux ]; then
  mkdir -p "$(dirname "$DESKTOP")"
  cat > "$DESKTOP" <<DESK
[Desktop Entry]
Type=Application
Name=Dom
Comment=Your desktop companion
Exec=sh "$EL/scripts/companion.sh"
Icon=$ICON
Terminal=false
Categories=Utility;
StartupNotify=false
StartupWMClass=electron
DESK
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
  # Ubuntu 24.04+ keeps Chromium's sandbox off until one AppArmor rule allows this copy of Electron (it stays ON: no --no-sandbox)
  if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ] && [ ! -e "/etc/apparmor.d/desktop-companion-$(printf %s "$(realpath "$EL/node_modules/electron/dist/electron")" | cksum | cut -d' ' -f1)" ]; then
    say ""
    say "One more step (Ubuntu blocks the app's sandbox until you allow it, needs your password):"
    if (: < /dev/tty) 2>/dev/null && command -v sudo >/dev/null 2>&1; then
      printf 'Allow it now with sudo? [y/N] '
      read -r answer < /dev/tty || answer=n
      case "$answer" in y | Y | yes) sudo sh "$EL/scripts/allow-sandbox.sh" ;; *) say "Later, run:  sudo sh $EL/scripts/allow-sandbox.sh" ;; esac
    else
      say "Run:  sudo sh $EL/scripts/allow-sandbox.sh"
    fi
  fi
  say ""
  say "Dom is installed. Open it from your app grid (search for Dom)."
else
  mkdir -p "$HOME/Applications"
  ELECTRON_APP=$EL/node_modules/electron/dist/Electron.app
  [ -d "$ELECTRON_APP" ] || die "Electron did not download. Run this line again."
  "$EL/node_modules/.bin/electron" "$EL/scripts/make-icons.mjs" "$ICON" "$BASE/icons" >/dev/null 2>&1 || true
  rm -rf "$BUNDLE"
  cp -R "$ELECTRON_APP" "$BUNDLE"
  P=$BUNDLE/Contents/Info.plist
  # set the key, or add it when this Electron version lacks it
  pb() { /usr/libexec/PlistBuddy -c "Set :$1 \"$2\"" "$P" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :$1 $3 \"$2\"" "$P"; }
  pb CFBundleName Dom string
  pb CFBundleDisplayName Dom string
  pb CFBundleIdentifier com.clawd.companion string
  pb LSUIElement true bool   # menu-bar app: no Dock icon
  pb NSMicrophoneUsageDescription "Dom listens when you ask it to speak." string
  pb NSAppleEventsUsageDescription "Dom controls Spotify or Music and the dark mode switch when you ask." string
  if [ -f "$BASE/icons/clawd.icns" ]; then cp "$BASE/icons/clawd.icns" "$BUNDLE/Contents/Resources/clawd.icns"; pb CFBundleIconFile clawd.icns string; fi
  mkdir -p "$BUNDLE/Contents/Resources/app"
  node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ name: "clawd", productName: "Dom", version: "1.0.0", main: process.argv[2] }) + "\n")' "$BUNDLE/Contents/Resources/app/package.json" "$EL/dist/companion.js"
  xattr -cr "$BUNDLE" 2>/dev/null || true
  codesign --force --deep --sign - "$BUNDLE" >/dev/null 2>&1 || say "(could not sign the app; if macOS refuses to open it, right-click it and choose Open)"
  say ""
  say "Dom is installed in ~/Applications. Opening it now; its icon is in the menu bar."
  open "$BUNDLE"
fi
