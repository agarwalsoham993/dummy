#!/bin/sh
# Runs a command on a virtual screen when one is available, so the tests never put windows on the real desktop.
if command -v xvfb-run >/dev/null 2>&1 && [ -z "${NO_XVFB:-}" ]; then exec xvfb-run -a "$@"; fi
exec "$@"
