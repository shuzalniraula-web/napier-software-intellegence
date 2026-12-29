#!/usr/bin/env bash
# Napier Build Space: start Codex with a guided sign-in.
#
# - Already signed in (~/.codex/auth.json exists): exec codex directly.
# - Otherwise: try the official device-code flow. If OpenAI refuses with
#   "Enable device code sign-in ... in ChatGPT Security Settings", explain
#   the exact fix (instead of a dead-end error) and offer the documented
#   API-key fallback. The API key is read silently and piped straight to
#   `codex login --with-api-key`; it is never echoed, logged, or stored by
#   this script beyond what codex itself writes to ~/.codex/auth.json.
set -u

CODEX_HOME_DIR="${CODEX_HOME:-$HOME/.codex}"

if [ -f "$CODEX_HOME_DIR/auth.json" ]; then
  exec codex "$@"
fi

if codex login --device-auth; then
  if [ -f "$CODEX_HOME_DIR/auth.json" ]; then
    exec codex "$@"
  fi
  echo "Device sign-in finished without an auth file; run 'codex' to retry."
  exit 0
fi

cat <<'EOF'

------------------------------------------------------------------
Codex could not start device-code sign-in. This is an OpenAI account
setting, not a Napier problem: device codes are OFF until you enable
them once in ChatGPT:

  1. Open https://chatgpt.com/settings/security
  2. Settings -> Security and login -> App security
  3. Turn ON "Enable device code sign-in for Codex, Excel,
     PowerPoint, and Word"
  4. Come back here and run:  start-codex   (or click Start Codex)

On a Business/Enterprise/Edu workspace that switch is controlled by
your workspace admin (workspace permissions) — ask them to enable
device-code sign-in for Codex; your personal setting alone may not
be enough.
------------------------------------------------------------------
EOF

printf "Use an OpenAI API key instead? [y/N] "
if read -r -s -t 60 answer && [ "$answer" = "y" ]; then
  printf "\nPaste your OpenAI API key (hidden, Enter when done): "
  read -r -s -t 120 api_key
  printf "\n"
  if [ -n "${api_key:-}" ]; then
    if printf %s "$api_key" | codex login --with-api-key; then
      unset api_key
      exec codex "$@"
    fi
  fi
  echo "API key sign-in did not complete; nothing was stored by this script."
fi
echo "Tip: instead of an API key you can also copy an existing ~/.codex/auth.json (from a machine where 'codex login' already succeeded) into ~/.codex/ — it persists here like any other home file."
exit 1
