#!/usr/bin/env bash
# Napier Build Space: start Codex with a guided sign-in.
#
# - Already signed in (~/.codex/auth.json exists): exec codex directly.
# - Otherwise: run the official device-code flow, watch its output live,
#   and as soon as Codex prints the sign-in link + one-time code, print
#   big step-by-step instructions (with the clickable link) so the user
#   knows exactly where to paste the code. If OpenAI refuses (device
#   codes disabled on the account), explain the exact fix and offer the
#   documented API-key fallback. The API key is read silently and piped
#   straight to `codex login --with-api-key`; it is never echoed, logged,
#   or stored by this script beyond what codex itself writes.
set -u

CODEX_HOME_DIR="${CODEX_HOME:-$HOME/.codex}"

if [ -f "$CODEX_HOME_DIR/auth.json" ]; then
  exec codex "$@"
fi

device_auth_guided() {
  local url="" code="" shown=0
  codex login --device-auth 2>&1 | while IFS= read -r line; do
    printf '%s\n' "$line"
    clean=$(printf '%s' "$line" | sed 's/\x1b\[[0-9;]*[A-Za-z]//g')
    if [ -z "$url" ]; then
      found=$(printf '%s' "$clean" | grep -oE 'https://[^[:space:]]+' | head -1 || true)
      [ -n "$found" ] && url="$found"
    fi
    if [ -z "$code" ]; then
      found=$(printf '%s' "$clean" | grep -oE '\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b' | head -1 || true)
      [ -n "$found" ] && code="$found"
    fi
    if [ -n "$url" ] && [ -n "$code" ] && [ "$shown" = 0 ]; then
      shown=1
      cat <<EOF

============================================================
  SIGN IN TO CODEX — FOLLOW THESE 4 STEPS:

  STEP 1: Click this link in the terminal (or type it in
          your browser):
          $url

  STEP 2: Sign in with your ChatGPT account
          (the same account where you turned ON device
          code sign-in in Security settings)

  STEP 3: Paste this one-time code:
          >>>>>>>>>>  $code  <<<<<<<<<<
          (it expires in 15 minutes)

  STEP 4: Come back here and wait a few seconds.
          Codex signs in automatically — do NOT close
          this terminal.
============================================================

EOF
    fi
  done
  return ${PIPESTATUS[0]}
}

if device_auth_guided; then
  if [ -f "$CODEX_HOME_DIR/auth.json" ]; then
    exec codex "$@"
  fi
  echo "Device sign-in finished without an auth file; run 'codex' to retry."
  exit 0
fi

cat <<'EOF'

------------------------------------------------------------------
Codex could not finish device-code sign-in. This is an OpenAI
account setting, not a Napier problem: device codes are OFF until
you enable them once in ChatGPT:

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
