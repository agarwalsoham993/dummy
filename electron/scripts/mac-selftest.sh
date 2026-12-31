#!/bin/sh
# Run this on a real Mac (yours or a friend's) to check everything about Dom that a computer can check, in one go.
#   sh ~/.clawd/app/electron/scripts/mac-selftest.sh      (installed Dom; in a checkout: sh electron/scripts/mac-selftest.sh)
# It changes nothing outside temp files (in a checkout it also rebuilds dist/). It posts a few real clicks and keys into a small test window it opens
# itself (needs the Accessibility permission for Terminal; macOS asks the first time). Then it prints what only a person can check.
[ "$(uname -s)" = "Darwin" ] || { echo "This is for a Mac."; exit 1; }
cd "$(dirname "$0")/.." || exit 1
# the installer's own Node and Python, when they are there: a Mac without developer tools has no other
for d in "$HOME"/.clawd/runtime/node-*/bin "$HOME"/.clawd/runtime/python-*/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done; export PATH
pass=0; fail=0
step() { printf '\n== %s\n' "$1"; shift; if "$@"; then pass=$((pass+1)); echo "-> ok"; else fail=$((fail+1)); echo "-> FAILED"; fi; }
sw_vers; uname -m
export COMPANION_DATA_DIR="$(mktemp -d)" PII_STORE="$(mktemp -d)/none.json"
# the installer keeps only what Dom itself uses. The tests need more, so they run in a copy: your installed Dom is not touched, whatever fails
if [ ! -d node_modules/typescript ]; then
  echo "Getting the test tools (a few minutes)…"
  COPY=$(mktemp -d); trap 'rm -rf "$COPY"' EXIT
  { (cd .. && tar --exclude node_modules --exclude .git -cf - .) | tar -xf - -C "$COPY"; } && cd "$COPY/electron" || { echo "could not make a copy to test"; exit 1; }
  { npm ci --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 && node node_modules/electron/install.js; } || { echo "could not get the test tools: check the internet connection and run this again"; exit 1; }
fi
npm run build >/dev/null 2>&1 || { echo "build failed"; exit 1; }
step "Control screen helper (CoreGraphics, Accessibility check, Retina scaling)" python3 -B scripts/remote_mac.py selftest
step "CLI sandbox (sandbox-exec)" python3 -B ../pii/macbox.py selftest
step "Wake-word listener framing" python3 -B ../pii/listen.py selftest
step "Voice cannot start anything" node scripts/voice-guard-smoke.mjs
step "Voice flow with a fake microphone" npm run test:voice
step "Wake-word audio tap (microphone page)" npm run test:tap
step "Screenshot of the main display (Screen Recording prompt may appear)" npm run test:mac-shot
step "Global shortcuts register" npm run test:shortcuts
step "Real clicks, typing, shortcut and scroll (Accessibility)" env MAC_EVENTS_REQUIRED=1 npm run test:mac-events
step "Windows: Setup, chat, dashboard, home" sh -c 'npm run test:setup && npm run test:panel && npm run test:dash && npm run test:home'
step "The whole app, driven like a person would" npm run test:app
step "Control screen engine, instant commands, pointer" npm run test:act
printf '\n%s passed, %s failed.\n\nOnly a person can check these (tick each):\n' "$pass" "$fail"
cat <<'LIST'
 [ ] Menu-bar icon appears, a click opens its menu, "Show the panel" and Quit work; no Dom icon in the Dock
 [ ] Open Dom again from Applications or Spotlight while it runs: the panel comes to the front
 [ ] First Control use: Dom opens System Settings > Accessibility; after allowing, a click lands where the orange ring was
 [ ] First screenshot asks for Screen Recording; first Speak asks for Microphone; Screen Recording works after quitting and reopening Dom, Microphone at once
 [ ] Say the name with music playing: it is ignored. Say it quietly: Dom listens, and the words wait for Enter
 [ ] Start at login: restart the Mac, Dom is in the menu bar and not in the Dock
 [ ] VoiceOver (Cmd+F5): Tab through Setup, the chat panel and the dashboard; it makes sense by ear (that every control has a name is tested on GitHub's Macs)
 [ ] Cmd+Option+C / V / S / X do their jobs
LIST
[ "$fail" = 0 ]
