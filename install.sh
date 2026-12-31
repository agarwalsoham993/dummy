#!/bin/sh
# Installs Dom on macOS or Linux. One line, no terminal needed afterwards:
#   curl -fsSL https://raw.githubusercontent.com/agarwalsoham993/dummy/mac/install.sh | sh
# Update: run the same line again. Remove the app:  curl -fsSL <same address> | sh -s -- --uninstall
# Remove the app AND everything it saved (settings, keys, chats, caches):  ... | sh -s -- --purge
#
# What it does: gets the code into ~/.clawd, installs its packages there, builds it, and adds Dom to your apps
# (Applications on a Mac, the app grid on Linux). Nothing is installed system-wide and nothing needs sudo, except one
# optional Ubuntu step it asks about. A Mac needs nothing first: no Homebrew, no Xcode tools, no git, Node or Python (Dom gets
# its own Node and Python inside ~/.clawd, each checked against a fixed checksum). It does not start with your computer until you switch "Start when I sign in" on
# in the app's own panel.
#
# Settings for testing and forks: CLAWD_REPO (git address), CLAWD_REF (branch or tag), CLAWD_HOME (install folder).
set -eu
main() { # the whole script is one function: a download cut off half-way runs nothing
REPO=${CLAWD_REPO:-https://github.com/agarwalsoham993/dummy.git}
REF=${CLAWD_SHA:-${CLAWD_REF:-mac}} # CLAWD_SHA: one exact version, from "update yourself"
unset CLAWD_SHA # not for the Dom this script opens: it would take that version for the branch to follow
BASE=${CLAWD_HOME:-$HOME/.clawd}
case "$BASE" in *..* | */) echo "Dom install: CLAWD_HOME must be a plain full path" >&2; exit 1 ;; /*/*) ;; *) echo "Dom install: HOME or CLAWD_HOME is not a usable folder" >&2; exit 1 ;; esac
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

# Mac: end the running Dom (only the one in this bundle), so that its files can be replaced and "open" starts the new one
mac_pids() { pgrep -a -f "^$BUNDLE/Contents/MacOS/" || true; } # -a: a Mac's pgrep leaves out the programs that started it, and with "update yourself" that is Dom
mac_stop() {
  [ -n "$(mac_pids)" ] || return 0
  say "Closing the running Dom…"
  # shellcheck disable=SC2046
  kill $(mac_pids) 2>/dev/null || true
  n=0; while [ -n "$(mac_pids)" ] && [ $n -lt 20 ]; do sleep 0.5; n=$((n + 1)); done
  # shellcheck disable=SC2046
  [ -z "$(mac_pids)" ] || kill -9 $(mac_pids) 2>/dev/null || true
}

UNINSTALL=0; PURGE=0
for arg in "$@"; do case "$arg" in --uninstall) UNINSTALL=1 ;; --purge) UNINSTALL=1; PURGE=1 ;; esac; done

# Where Dom keeps your things (Linux and Mac): settings and encrypted keys, chats and feedback and the voice model, caches.
# Your notes folder and the CLIs' own sign-ins (claude, codex, agy) are never touched.
if [ "$OS" = Darwin ]; then USERDATA=$HOME/Library/Application\ Support/desktop-companion; else USERDATA=${XDG_CONFIG_HOME:-$HOME/.config}/desktop-companion; fi
SHARE=$HOME/.local/share/claude-companion
CACHE=$HOME/.cache/claude-companion
BUNDLE_ID=com.clawd.companion

if [ "$UNINSTALL" = 1 ]; then
  # Linux: the four GNOME shortcuts "install shortcuts" added would point at a deleted script
  if [ "$OS" = Linux ] && command -v gsettings >/dev/null 2>&1; then
    SCHEMA=org.gnome.settings-daemon.plugins.media-keys
    KB=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
    list=$(gsettings get $SCHEMA custom-keybindings 2>/dev/null || true)
    if [ -n "$list" ]; then
      for id in open speak screen control; do
        gsettings reset-recursively $SCHEMA.custom-keybinding:"$KB/clawd-$id/" 2>/dev/null || true
        list=$(printf '%s' "$list" | sed -e "s#, '$KB/clawd-$id/'##" -e "s#'$KB/clawd-$id/', ##" -e "s#'$KB/clawd-$id/'##")
      done
      [ "$list" = "[]" ] && list="@as []"
      gsettings set $SCHEMA custom-keybindings "$list" 2>/dev/null || true
    fi
  fi
  # Linux (Ubuntu 24.04+): the AppArmor rule from the install needs sudo to remove; ask, never do it silently
  if [ "$OS" = Linux ] && [ -x "$EL/node_modules/electron/dist/electron" ]; then
    PROFILE=/etc/apparmor.d/desktop-companion-$(printf %s "$(realpath "$EL/node_modules/electron/dist/electron")" | cksum | cut -d' ' -f1)
    if [ -e "$PROFILE" ]; then
      CMD="sudo sh -c 'apparmor_parser -R $PROFILE; rm -f $PROFILE'"
      if (: < /dev/tty) 2>/dev/null && command -v sudo >/dev/null 2>&1; then
        printf 'Also remove the sandbox rule the install added (%s, needs your password)? [y/N] ' "$PROFILE"
        read -r answer < /dev/tty || answer=n
        case "$answer" in y | Y | yes) sudo sh -c "apparmor_parser -R '$PROFILE'; rm -f '$PROFILE'" ;; *) say "Later, run:  $CMD" ;; esac
      else say "To remove the sandbox rule the install added, run:  $CMD"; fi
    fi
  fi
  if [ "$OS" = Darwin ]; then mac_stop; fi
  # Mac: drop the "Start when I sign in" login item first (best effort; it needs the app's name, so before the app is deleted)
  [ "$OS" = Darwin ] && osascript -e 'tell application "System Events" to delete login item "Dom"' >/dev/null 2>&1 || true
  rm -f "$DESKTOP" "$OLD_DESKTOP" "$AUTOSTART"
  rm -rf "$BUNDLE" "$OLD_BUNDLE" "$APP" "$BASE/icons" "$BASE/staging" "$BASE/runtime"
  rm -f "$BASE/listener.log" "$BASE/installing.lock"
  rmdir "$BASE" 2>/dev/null || true   # only when nothing else lives there
  if [ "$PURGE" = 1 ]; then
    say "Deleting Dom's data:"
    for d in "$USERDATA" "$SHARE" "$CACHE"; do [ -e "$d" ] && say "  $d"; rm -rf "$d"; done
    if [ "$OS" = Darwin ]; then
      # the key that locks Dom's saved API keys, and the permissions macOS remembers for Dom
      security delete-generic-password -s "desktop-companion Safe Storage" >/dev/null 2>&1 || true
      for svc in ScreenCapture Microphone AppleEvents; do tccutil reset "$svc" "$BUNDLE_ID" >/dev/null 2>&1 || true; done
    else
      say "One thing is left to you: the entry \"desktop-companion Safe Storage\" in your keyring (Passwords and Keys); it holds no data of yours now."
    fi
    say "Dom and its data are removed. Your notes folder was not touched."
  else
    say "Dom is removed. Your chats, settings and keys are kept in $SHARE, $CACHE and $USERDATA."
    say "To delete those too:  curl -fsSL <the same address> | sh -s -- --purge"
  fi
  exit 0
fi
case "$OS" in Linux | Darwin) ;; *) die "this script is for macOS and Linux. On Windows use install.ps1." ;; esac

if [ "$OS" = Darwin ]; then
  # ---- Mac: Dom's own Node and Python, and the code as a plain download ----
  # Never the Mac's own git, python3 or Homebrew: without Apple's developer tools git and python3 are stubs that open an install
  # dialog, and a Homebrew upgrade of Python would break the speech recogniser's compiled part.
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || die "Dom needs macOS 13 (Ventura) or newer; this Mac has $(sw_vers -productVersion)."
  NODE_V=v24.24.0; PY_V=3.13.18; PY_REL=20261215
  # not uname: a Terminal running under Rosetta says x86_64 on an Apple-silicon Mac
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
    NODE_A=arm64; NODE_SUM=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
    PY_A=aarch64; PY_SUM=d48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8
  else
    NODE_A=x64; NODE_SUM=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
    PY_A=x86_64; PY_SUM=f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0
  fi
  RT=$BASE/runtime; NODE_D=node-$NODE_V-$NODE_A; PY_D=python-$PY_V-$PY_REL-$PY_A
  # everything is made in one staging folder inside ~/.clawd and moved into place whole
  mkdir -p "$RT"
  # one install at a time (shlock is part of macOS and ignores the lock of a process that is gone)
  shlock -f "$BASE/installing.lock" -p $$ || die "another install of Dom is still running. Wait for it to finish, then run the line again."
  trap 'rm -f "$BASE/installing.lock"' EXIT
  if [ ! -d "$APP" ] && [ -d "$BASE/staging/old-app" ]; then mv "$BASE/staging/old-app" "$APP"; fi # the last install was cut off during the swap
  rm -rf "$BASE/staging/"; ST=$BASE/staging; mkdir -p "$ST"
  get() { curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors -o "$2" "$1" || die "could not download $1. Check the internet connection and run the same line again."; }
  runtime() { # <folder name> <address> <sha256>
    [ -d "$RT/$1" ] && return 0
    get "$2" "$ST/$1.tar.gz"
    echo "$3  $ST/$1.tar.gz" | shasum -a 256 -c - >/dev/null 2>&1 || die "the download $2 is not the expected file (wrong checksum). It was not used."
    mkdir "$ST/$1"; tar -xzf "$ST/$1.tar.gz" -C "$ST/$1" --strip-components 1
    mv "$ST/$1" "$RT/$1"
  }
  say "Getting Dom's own Node and Python (about 75 MB, only the first time)…"
  runtime "$NODE_D" "https://nodejs.org/dist/$NODE_V/node-$NODE_V-darwin-$NODE_A.tar.gz" "$NODE_SUM"
  runtime "$PY_D" "https://github.com/astral-sh/python-build-standalone/releases/download/$PY_REL/cpython-$PY_V%2B$PY_REL-$PY_A-apple-darwin-install_only_stripped.tar.gz" "$PY_SUM"
  PY=$RT/$PY_D/bin/python3
  PATH=$RT/$NODE_D/bin:$RT/$PY_D/bin:/usr/bin:/bin:/usr/sbin:/sbin; export PATH
  npm_config_cache=$RT/npm-cache; export npm_config_cache
  # the only extra package: reading PDFs in /batch (without it, only PDFs are skipped)
  "$PY" -c 'import pypdf' 2>/dev/null || "$PY" -m pip install --quiet --no-cache-dir --disable-pip-version-check pypdf==7.4.2 || say "(PDF reading could not be added; run this line again later)"

  # The new version is built beside the installed one and swapped in at the end: a failed update leaves the working Dom alone.
  say "Getting Dom…"
  case "$REPO" in
    https://github.com/*)
      get "${REPO%.git}/archive/$REF.tar.gz" "$ST/dom.tar.gz"
      mkdir "$ST/app"; tar -xzf "$ST/dom.tar.gz" -C "$ST/app" --strip-components 1
      # GitHub writes the commit into the archive's header: it is what "version" in a feedback report shows
      "$PY" -c 'import sys, tarfile; print(tarfile.open(sys.argv[1]).pax_headers.get("comment", "")[:7])' "$ST/dom.tar.gz" > "$ST/app/.version" ;;
    *) git clone --quiet --depth 1 --branch "$REF" "$REPO" "$ST/app" ;; # a fork kept elsewhere: needs git
  esac
  printf '%s\n' "$PY" > "$ST/app/electron/.python"
  SRC=$ST/app/electron
else
  # ---- Linux: git, Node 22.12+ (Electron's own installer needs it) and Python 3.9+ must already be there ----
  have_node() { command -v node >/dev/null 2>&1 && node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)'; }
  have_py() { command -v python3 >/dev/null 2>&1 && python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))'; }
  missing=""
  command -v git >/dev/null 2>&1 || missing="$missing git"
  have_node || missing="$missing node"
  have_py || missing="$missing python3"
  if [ -n "$missing" ]; then
    say "Dom needs these first:$missing"
    say "For example:  sudo apt install git nodejs npm python3   (Node must be version 22.12 or newer: https://nodejs.org)"
    exit 1
  fi
  mkdir -p "$BASE"
  if command -v flock >/dev/null 2>&1; then exec 9>"$BASE/installing.lock"; flock -n 9 || die "another install of Dom is still running. Wait for it to finish, then run the line again."; fi
  if [ ! -d "$APP" ] && [ -d "$BASE/staging/old-app" ]; then mv "$BASE/staging/old-app" "$APP"; fi # the last install was cut off during the swap
  rm -rf "$BASE/staging/"; ST=$BASE/staging; mkdir -p "$ST/app"
  # The new version is built beside the installed one and swapped in at the end: a failed update leaves the working Dom alone.
  say "Getting Dom…"
  git -C "$ST/app" init --quiet
  git -C "$ST/app" fetch --quiet --depth 1 "$REPO" "$REF" || die "could not get $REF from $REPO. Check the internet connection and run the same line again."
  git -C "$ST/app" checkout --quiet FETCH_HEAD
  git -C "$ST/app" rev-parse --short=7 HEAD > "$ST/app/.version"
  command -v python3 > "$ST/app/electron/.python"
  SRC=$ST/app/electron
fi
say "Installing packages (a few minutes the first time)…"
cd "$SRC"
npm ci --ignore-scripts --no-audit --no-fund --prefer-offline --loglevel=error  # scripts off: the terminal feature's native module is not needed here
node node_modules/electron/install.js                                           # …but Electron itself needs its one download step
npm run --silent build
node scripts/slim.mjs "$SRC"
if [ "$OS" = Linux ]; then # everything worked: swap it in
  cd "$BASE"
  if [ -d "$APP" ]; then mv "$APP" "$ST/old-app"; fi
  mv "$ST/app" "$APP" || { mv "$ST/old-app" "$APP" 2>/dev/null || true; die "could not put the new version in place; the old one is back."; }
  rm -rf "$BASE/staging/"
fi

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
  if pgrep -u "$(id -u)" -f "$EL/dist/companion.js" >/dev/null 2>&1; then say "Dom is updated. It is still running the old version: choose Quit in its tray menu, then open it again."
  else say "Dom is installed. Open it from your app grid (search for Dom)."; fi
else
  mkdir -p "$HOME/Applications"
  ELECTRON_APP=$SRC/node_modules/electron/dist/Electron.app
  [ -d "$ELECTRON_APP" ] || die "Electron did not download. Run this line again."
  "$SRC/node_modules/.bin/electron" "$SRC/scripts/make-icons.mjs" "$SRC/mascot/dom-icon.png" "$BASE/icons" >/dev/null 2>&1 || true
  NB=$ST/Dom.app
  cp -R "$ELECTRON_APP" "$NB"
  P=$NB/Contents/Info.plist
  # set the key, or add it when this Electron version lacks it
  pb() { /usr/libexec/PlistBuddy -c "Set :$1 \"$2\"" "$P" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :$1 $3 \"$2\"" "$P"; }
  pb CFBundleName Dom string
  pb CFBundleDisplayName Dom string
  pb CFBundleIdentifier "$BUNDLE_ID" string
  pb LSUIElement true bool   # menu-bar app: no Dock icon
  pb NSMicrophoneUsageDescription "Dom listens when you ask it to speak." string
  pb NSAppleEventsUsageDescription "Dom controls Spotify or Music and the dark mode switch when you ask." string
  if [ -f "$BASE/icons/clawd.icns" ]; then cp "$BASE/icons/clawd.icns" "$NB/Contents/Resources/clawd.icns"; pb CFBundleIconFile clawd.icns string; fi
  mkdir -p "$NB/Contents/Resources/app"
  # the bundle only points at the code in ~/.clawd/app, so it stays the same, signature included, until Electron itself changes
  # (through a starter file: Electron reads "main" as relative, even an absolute path; the name is the one companion.ts sets, for one settings folder)
  printf '%s\n' '{ "name": "desktop-companion", "version": "1.0.0", "main": "main.mjs" }' >"$NB/Contents/Resources/app/package.json"
  node -e 'require("fs").writeFileSync(process.argv[1], `import ${JSON.stringify(require("url").pathToFileURL(process.argv[2]).href)};\n`)' "$NB/Contents/Resources/app/main.mjs" "$EL/dist/companion.js"
  xattr -cr "$NB" 2>/dev/null || true
  { codesign --force --deep --sign - "$NB" && codesign --verify --deep "$NB"; } >"$ST/sign.log" 2>&1 || { cat "$ST/sign.log" >&2; die "macOS could not sign the app. Your installed Dom, if any, is unchanged."; }

  # ---- everything worked: swap it in ----
  mac_stop
  if [ -d "$APP" ]; then mv "$APP" "$ST/old-app"; fi
  mv "$ST/app" "$APP" || { mv "$ST/old-app" "$APP" 2>/dev/null || true; die "could not put the new version in place; the old one is back."; }
  cd "$EL"
  # macOS ties your permissions (Accessibility, Screen Recording, Microphone, Keychain) to the signature: keep the bundle when it is the same
  hash_of() { codesign -dvvv "$1" 2>&1 | sed -n 's/^CDHash=//p'; }
  RENEWED=0
  if [ ! -d "$BUNDLE" ]; then mv "$NB" "$BUNDLE"
  elif [ "$(hash_of "$BUNDLE")" != "$(hash_of "$NB")" ] || ! codesign --verify --deep "$BUNDLE" 2>/dev/null; then
    RENEWED=1; mv "$BUNDLE" "$ST/old-Dom.app"; mv "$NB" "$BUNDLE"
  fi
  # an earlier version's Node and Python go too
  for d in "$RT"/node-* "$RT"/python-*; do case "${d##*/}" in "$NODE_D" | "$PY_D") ;; *) mv "$d" "$ST/" ;; esac; done

  say "Adding the speech recogniser for calling Dom by name (about 50 MB, stays on this Mac, off until you switch it on)…"
  if DOM_PYTHON=$PY sh "$EL/scripts/install-listener.sh" >"$BASE/listener.log" 2>&1; then rm -f "$BASE/listener.log"
  else say "(It could not be added now; everything else works. Run this line again later. Details: $BASE/listener.log)"; fi
  rm -rf "$BASE/staging/"
  say ""
  say "Dom is installed in ~/Applications. Opening it now; its icon is in the menu bar (top right of the screen)."
  if [ "$RENEWED" = 1 ]; then say "This update changed the app itself, so macOS may ask for its permissions again. If one looks switched on but does not work, remove Dom from that list in System Settings > Privacy & Security and add it again."; fi
  say "First time? Settings opens: click \"Use the free setup\" and paste a free Gemini key (https://aistudio.google.com/apikey)."
  open "$BUNDLE"
fi
}
main "$@"
