#!/bin/sh
# install.sh --uninstall / --purge against a throw-away HOME and a stand-in gsettings (the real desktop settings are never touched).
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd); INSTALL=$HERE/../../install.sh
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
H=$T/home; KB=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
mkdir -p "$H/.clawd/app/electron" "$H/.clawd/icons" "$H/.config/desktop-companion" "$H/.config/electron" "$H/.local/share/claude-companion/chats" \
  "$H/.local/share/applications" "$H/.cache/claude-companion" "$H/.config/autostart" "$H/Notes" "$T/bin"
touch "$H/.local/share/applications/dom.desktop" "$H/.config/autostart/desktop-companion.desktop" "$H/Notes/keep.md"
cat > "$T/bin/gsettings" <<STUB
#!/bin/sh
echo "\$*" >> "$T/log"
[ "\$1" = get ] && echo "['/o/mine/', '$KB/clawd-open/', '$KB/clawd-speak/', '$KB/clawd-screen/', '$KB/clawd-control/']"
exit 0
STUB
chmod +x "$T/bin/gsettings"
# XDG_* are cleared: install.sh would otherwise resolve its folders from the real ones and --purge could delete real data
run() { env -u XDG_CONFIG_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME HOME=$H PATH=$T/bin:$PATH sh "$INSTALL" "$@" >/dev/null; }
fail() { echo "  FAIL $1"; exit 1; }
[ "$(uname -s)" = Linux ] || { echo "  skip (Linux only)"; exit 0; }
run --uninstall
[ ! -e "$H/.clawd" ] && [ ! -e "$H/.local/share/applications/dom.desktop" ] && [ ! -e "$H/.config/autostart/desktop-companion.desktop" ] || fail "uninstall leaves the app, launcher or login entry"
[ -d "$H/.local/share/claude-companion" ] && [ -d "$H/.config/desktop-companion" ] && [ -d "$H/.cache/claude-companion" ] || fail "plain uninstall must keep the user's data"
grep -q "custom-keybindings \['/o/mine/'\]" "$T/log" || fail "the four Dom shortcuts must go, the user's own stay: $(tail -1 "$T/log")"
echo "  ok   --uninstall removes the app, launcher, login entry and shortcuts and keeps data"
run --purge
[ ! -e "$H/.local/share/claude-companion" ] && [ ! -e "$H/.config/desktop-companion" ] && [ ! -e "$H/.cache/claude-companion" ] || fail "purge leaves data behind"
[ -f "$H/Notes/keep.md" ] && [ -d "$H/.config/electron" ] || fail "purge must not touch notes or other apps' folders"
echo "  ok   --purge deletes Dom's data and nothing else"
