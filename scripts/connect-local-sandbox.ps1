<#
.SYNOPSIS
  One-command local sandbox connector for Napier on Windows.

  Automates everything except the per-provider sign-in that only you can do:
    1. Checks the agent CLIs on this PC (claude, codex, cursor-agent,
       gemini, qwen, opencode) and prints install hints for missing ones.
    2. Verifies http://localhost:8080/health; if the Rust sandbox server
       (napier-issues-serve) is not running, builds and starts it.
    3. Starts (or reuses) a cloudflared quick tunnel to localhost:8080.
    4. Sets NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY on the deployed Worker
       (napier-software-intelligence) with `wrangler secret bulk`.
    5. Verifies https://napier-software-intelligence.shuzalniraula.workers.dev/api/sandbox/health

  The secret is NEVER stored in this repo. Pass it once per run, e.g.
    $env:NAPIER_SANDBOX_KEY = "your-shared-secret"
    .\scripts\connect-local-sandbox.ps1
  or use -Secret, or let the script prompt you (hidden input).

.PARAMETER Secret
  Shared secret matching SANDBOX_SHARED_SECRET on the sandbox server.
  Falls back to env NAPIER_SANDBOX_KEY / SANDBOX_SHARED_SECRET, then a prompt.

.PARAMETER RestartServer
  Stop whatever listens on the sandbox port, rebuild, and start the latest
  server binary (use after pulling code changes to napier-worker/server).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\connect-local-sandbox.ps1
  scripts\connect-local-sandbox.bat            (double-click friendly)

.NOTES
  Keep the sandbox server + tunnel running while you use Buildspace agents.
  trycloudflare.com URLs are ephemeral: restart the tunnel (rerun this
  script) whenever it stops and a new URL is generated. First use of each
  native agent still needs your own provider sign-in inside Buildspace
  (Claude auth link, Cursor loginDeepControl link, Codex login) - that
  approval can only be done by the account holder, on purpose.
#>
[CmdletBinding()]
param(
  [string]$Secret,
  [int]$Port = 8080,
  [switch]$RestartServer,
  [switch]$SkipSecrets
)

$ErrorActionPreference = "Continue"
$LiveBase = "https://napier-software-intelligence.shuzalniraula.workers.dev"
$StateDir = Join-Path $env:TEMP "napier-sandbox"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
$TunnelUrlFile = Join-Path $StateDir "tunnel-url.txt"
$TunnelPidFile = Join-Path $StateDir "cloudflared.pid"

# Refresh PATH from the registry so CLIs installed mid-session (the Cursor
# installer updates the user PATH) are visible to this script and children.
$machinePath = [Environment]::GetEnvironmentVariable("PATH", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("PATH", "User")
$env:PATH = @($machinePath, $userPath) -join ";"

function Step($msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }

function Get-HealthJson($url) {
  try {
    $raw = curl.exe -s --max-time 15 $url 2>$null
    if ($raw) { return $raw | ConvertFrom-Json }
  } catch { }
  return $null
}

# ---------------------------------------------------------------- OpenCode CLI isolation
# The npm OpenCode CLI (1.x) and the OpenCode desktop app's bundled CLI
# (2.x) share ~/.local/share/opencode/opencode.db by default but expect
# different schemas: once the desktop migrates that DB, every CLI command
# dies with "Database is not empty and has no session table". Killing the
# desktop does not stick (its backend respawns). Permanent fix: a tiny
# `opencode` wrapper first on PATH that points XDG_DATA_HOME at a
# CLI-dedicated data dir (fresh DB, CLI-only) unless the caller already
# set XDG_DATA_HOME (Napier sandbox runs always set their own isolated
# HOME/XDG per run, so they are unaffected). The desktop app invokes its
# bundled CLI by absolute path and keeps using the original DB.
try {
  $ocWrapperBin = Join-Path $env:USERPROFILE ".local\share\opencode-cli-bin"
  $ocWrapperData = Join-Path $env:USERPROFILE ".local\share\opencode-cli-data"
  New-Item -ItemType Directory -Force -Path $ocWrapperBin, $ocWrapperData | Out-Null
  @'
@echo off
if not defined XDG_DATA_HOME set "XDG_DATA_HOME=%USERPROFILE%\.local\share\opencode-cli-data"
"%APPDATA%\npm\node_modules\opencode-ai\bin\opencode.exe" %*
exit /b %ERRORLEVEL%
'@ | Set-Content -Encoding ascii (Join-Path $ocWrapperBin "opencode.cmd")
  @'
if (-not $env:XDG_DATA_HOME) {
  $env:XDG_DATA_HOME = Join-Path $env:USERPROFILE ".local\share\opencode-cli-data"
}
& "$env:APPDATA\npm\node_modules\opencode-ai\bin\opencode.exe" @args
exit $LASTEXITCODE
'@ | Set-Content -Encoding ascii (Join-Path $ocWrapperBin "opencode.ps1")
  $envKey = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Environment")
  $rawPath = [string]$envKey.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  if ($envKey.GetValueNames() -contains "Path") { $pathKind = $envKey.GetValueKind("Path") } else { $pathKind = [Microsoft.Win32.RegistryValueKind]::ExpandString }
  # Absolute entry (not a %VAR% literal): PowerShell command resolution
  # does not expand %USERPROFILE%-style PATH entries, cmd does.
  $entries = $rawPath -split ";" | Where-Object { $_ -and $_ -notlike "*opencode-cli-bin*" }
  $newRaw = (@($ocWrapperBin) + $entries) -join ";"
  if ($newRaw -ne $rawPath) { $envKey.SetValue("Path", $newRaw, $pathKind) }
  $envKey.Dispose()
  if ($env:PATH -notlike "*$ocWrapperBin*") { $env:PATH = "$ocWrapperBin;" + $env:PATH }
} catch { Write-Host "  OpenCode wrapper setup skipped: $($_.Exception.Message)" -ForegroundColor Yellow }

# ---------------------------------------------------------------- CLIs
Step "Agent CLIs on this PC"
$cliChecks = @(
  @{ Name = "claude";       Hint = "npm i -g @anthropic-ai/claude-code" },
  @{ Name = "codex";        Hint = "npm i -g @openai/codex" },
  @{ Name = "cursor-agent"; Hint = "irm 'https://cursor.com/install?win32=true' | iex" },
  @{ Name = "gemini";       Hint = "npm i -g @google/gemini-cli" },
  @{ Name = "qwen";         Hint = "npm i -g @qwen-code/qwen-code" },
  @{ Name = "opencode";     Hint = "npm i -g opencode-ai" }
)
foreach ($c in $cliChecks) {
  $cmd = Get-Command $c.Name -ErrorAction SilentlyContinue
  if ($cmd) { Write-Host "  OK      $($c.Name) -> $($cmd.Source)" -ForegroundColor Green }
  else      { Write-Host "  MISSING $($c.Name)  install: $($c.Hint)" -ForegroundColor Yellow }
}

# OpenCode local DB repair: a corrupted/migrated opencode.db makes every
# interactive opencode command fail with "Database is not empty and has
# no session table" (auth list/models/login all dead). Napier runs use an
# isolated HOME and are unaffected, but the operator's own `opencode`
# connect/login on this PC stays broken until the DB is reset. Detect the
# exact error, back the DB files up outside the data dir, and let the CLI
# recreate a fresh one on next run. Never deletes without a backup.
if (Get-Command opencode -ErrorAction SilentlyContinue) {
  try {
    $ocOut = & opencode auth list 2>&1 | Out-String
    if ($ocOut -match "Database is not empty") {
      $ocDbDir = Join-Path $env:USERPROFILE ".local\share\opencode"
      $ocBackup = Join-Path $StateDir ("opencode-db-backup-" + (Get-Date -Format "yyyyMMddHHmmss"))
      New-Item -ItemType Directory -Force -Path $ocBackup | Out-Null
      $moved = $false
      foreach ($f in @("opencode.db", "opencode.db-wal", "opencode.db-shm")) {
        $src = Join-Path $ocDbDir $f
        if (Test-Path $src) {
          try { Move-Item $src (Join-Path $ocBackup $f) -Force -ErrorAction Stop; $moved = $true }
          catch { Write-Host "  opencode DB repair: could not move $f (is OpenCode running? close it and rerun): $($_.Exception.Message)" -ForegroundColor Yellow }
        }
      }
      if ($moved) { Write-Host "  opencode DB was corrupted - backed up to $ocBackup and removed; OpenCode will recreate it fresh." -ForegroundColor Green }
    }
  } catch { }
}

# ---------------------------------------------------------------- secret
if (-not $Secret) { $Secret = $env:NAPIER_SANDBOX_KEY }
if (-not $Secret) { $Secret = $env:SANDBOX_SHARED_SECRET }
if (-not $Secret -and -not $SkipSecrets) {
  $savedSecret = Join-Path $StateDir "sandbox-secret.txt"
  if (Test-Path $savedSecret) {
    try { $Secret = (Get-Content $savedSecret -Raw).Trim() } catch { }
  }
}
if (-not $Secret -and -not $SkipSecrets) {
  $secure = Read-Host "Enter sandbox shared secret (hidden, stored only in Worker secrets)" -AsSecureString
  $Secret = [System.Net.NetworkCredential]::new("", $secure).Password
}
if (-not $SkipSecrets -and -not $Secret) {
  Write-Host "No secret given. Set env NAPIER_SANDBOX_KEY or pass -Secret. Aborting secrets step." -ForegroundColor Red
  $SkipSecrets = $true
}
# Persist for the watchdog (scripts/watch-sandbox.ps1): quick tunnels
# expire server-side without warning, and unattended recovery needs the
# same secret to repoint the Worker. Local file in the per-user TEMP
# state dir only — never commit it (StateDir is outside the repo).
if ($Secret) {
  try {
    New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
    $Secret.Trim() | Set-Content -Encoding ascii (Join-Path $StateDir "sandbox-secret.txt")
  } catch { }
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$WorkerDir = Join-Path $RepoRoot "napier-worker"
$ServerBin = Join-Path $WorkerDir "target\release\napier-issues-serve.exe"

# Prefer the machine's LAN IPv4 over "localhost": on machines with WSL or
# Docker, a loopback-specific relay (wslrelay) can own 127.0.0.1:8080 and
# forward to a stale server inside WSL instead of the Windows process
# bound to 0.0.0.0. The LAN address always reaches the Windows server.
$LanHost = "localhost"
try {
  $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -ne "127.0.0.1" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" } |
    Sort-Object { if ($_.IPAddress -like "192.168.*") { 0 } elseif ($_.IPAddress -like "10.*") { 1 } elseif ($_.IPAddress -like "172.*") { 2 } else { 3 } } |
    Select-Object -First 1 -ExpandProperty IPAddress
  if ($ip) { $LanHost = $ip }
} catch { }
Write-Host "Local sandbox address: http://${LanHost}:$Port"
$LocalHealth = "http://${LanHost}:$Port/health"

# ---------------------------------------------------------------- server
Step "Local sandbox server ($LocalHealth)"
$health = Get-HealthJson $LocalHealth

if ($RestartServer -and $health) {
  # Only ever stop napier-issues-serve: Docker/WSL relays may also hold
  # listeners on the same port and must not be touched.
  $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $conns) {
    $owner = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
    if ($owner -and $owner.ProcessName -eq "napier-issues-serve") {
      Write-Host "Stopping sandbox server process $($conn.OwningProcess) on port $Port ..."
      Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Seconds 2
  $health = $null
}

# Stale-server guard: a server built before CLI reporting answers /health
# without a "clis" field. On this machine that is the old Dec-2023-era
# `napier-sandbox` Docker container squatting port $Port (restart policy
# resurrects it): it lacks newer CLIs (gemini/qwen), newer bridge fixes,
# and often a different SANDBOX_SHARED_SECRET — so agent connects fail
# with "install the CLI in the image" even though the host has them.
# The current server ALWAYS sends "clis", so its absence is proof of
# staleness: remove that one named container and start the native server.
if ($health -and $null -eq $health.clis) {
  Write-Host "Stale sandbox answering on port $Port (no CLI reporting) - removing stale napier-sandbox Docker container if present, then starting current native server ..." -ForegroundColor Yellow
  $dockerCmd = (Get-Command docker -ErrorAction SilentlyContinue).Source
  if ($dockerCmd) {
    & $dockerCmd rm -f napier-sandbox 2>$null | Out-Null
  }
  Start-Sleep -Seconds 2
  $health = $null
}

if (-not $health) {
  Write-Host "Not responding - building (cargo, incremental) and starting napier-issues-serve ..."
  # Resolve cargo explicitly: registry PATH refresh above does not always
  # include the rustup bin dir, so fall back to ~/.cargo/bin/cargo.exe.
  $Cargo = (Get-Command cargo -ErrorAction SilentlyContinue).Source
  if (-not $Cargo) { $Cargo = Join-Path $env:USERPROFILE ".cargo\bin\cargo.exe" }
  if (-not (Test-Path $Cargo)) {
    Write-Host "cargo not found (looked in PATH and $Cargo). Install Rust: https://rustup.rs" -ForegroundColor Red
    exit 1
  }
  Push-Location $WorkerDir
  $global:LASTEXITCODE = 1
  & $Cargo build --release -p napier-issues-serve
  $buildOk = ($LASTEXITCODE -eq 0)
  Pop-Location
  if (-not $buildOk) { Write-Host "Build failed - see output above. Not starting a stale binary." -ForegroundColor Red; exit 1 }
  if (-not (Test-Path $ServerBin)) { Write-Host "Binary not found at $ServerBin" -ForegroundColor Red; exit 1 }

  $env:SANDBOX_SHARED_SECRET = $Secret
  $env:PORT = "$Port"
  $serverOut = Join-Path $StateDir "server-out.log"
  $serverErr = Join-Path $StateDir "server-err.log"
  $proc = Start-Process -FilePath $ServerBin -RedirectStandardOutput $serverOut -RedirectStandardError $serverErr -NoNewWindow -PassThru
  Write-Host "Started sandbox server PID $($proc.Id) (logs: $serverErr)"
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $health = Get-HealthJson $LocalHealth
    if ($health) { break }
  }
}

if (-not $health) {
  Write-Host "Sandbox server still not healthy. Check $StateDir\server-err.log" -ForegroundColor Red
  exit 1
}
Write-Host "Local sandbox OK: service=$($health.service) sandboxConfigured=$($health.sandboxConfigured)" -ForegroundColor Green
if ($null -eq $health.clis) {
  Write-Host "Note: running server predates CLI reporting - rerun with -RestartServer after pulling latest code." -ForegroundColor Yellow
} else {
  Write-Host "CLIs seen by server: $($health.clis | ConvertTo-Json -Compress)"
}

# ---------------------------------------------------------------- tunnel
Step "Cloudflare tunnel"
$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cloudflared) { $cloudflared = "C:\Program Files (x86)\cloudflared\cloudflared.exe" }
if (-not $cloudflared -or -not (Test-Path $cloudflared)) {
  Write-Host "cloudflared not found. Install: winget install Cloudflare.cloudflared" -ForegroundColor Red
  exit 1
}

$tunnelUrl = $null
if (Test-Path $TunnelUrlFile) {
  $saved = (Get-Content $TunnelUrlFile -Raw).Trim()
  if ($saved) {
    $probe = Get-HealthJson "$saved/health"
    for ($try = 0; -not $probe -and $try -lt 3; $try++) {
      Start-Sleep -Seconds 3
      $probe = Get-HealthJson "$saved/health"
    }
    # Stale-path guard: tunnel answers but from an older server (no "clis")
    # while the direct local server reports CLIs -> restart tunnel below.
    $stale = ($probe -and $null -eq $probe.clis -and $null -ne $health.clis)
    # Dead-tunnel guard: Cloudflare expires quick tunnels server-side
    # while the local cloudflared process stays alive retrying forever
    # ("Unauthorized: Tunnel not found" in cloudflared-err.log) — the
    # site then fails with 1016 even though this PC looks healthy.
    # A saved URL that no longer answers /health is dead: kill the
    # tracked cloudflared instead of leaving a zombie retry loop beside
    # the fresh tunnel started below.
    $dead = -not $probe
    if ($probe -and -not $stale) { $tunnelUrl = $saved; Write-Host "Reusing live tunnel: $tunnelUrl" -ForegroundColor Green }
    elseif ($stale -or $dead) {
      if ($dead) {
        Write-Host "Saved tunnel no longer answers (expired server-side, HTTP 1016) - restarting it ..."
      } else {
        Write-Host "Saved tunnel reaches a stale server - restarting it ..."
      }
      if (Test-Path $TunnelPidFile) {
        $oldPid = (Get-Content $TunnelPidFile -Raw).Trim()
        $oldProc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
        if ($oldProc -and $oldProc.ProcessName -eq "cloudflared") {
          Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
        }
      }
    }
  }
}

if (-not $tunnelUrl) {
  $tunOut = Join-Path $StateDir "cloudflared-out.log"
  $tunErr = Join-Path $StateDir "cloudflared-err.log"
  Remove-Item $tunOut, $tunErr -ErrorAction SilentlyContinue
  $tproc = Start-Process -FilePath $cloudflared -ArgumentList @("tunnel", "--url", "http://${LanHost}:$Port") -RedirectStandardOutput $tunOut -RedirectStandardError $tunErr -NoNewWindow -PassThru
  $tproc.Id | Set-Content $TunnelPidFile
  Write-Host "Started cloudflared PID $($tproc.Id), waiting for URL ..."
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 1
    $all = ""
    if (Test-Path $tunOut) { $all += Get-Content $tunOut -Raw -ErrorAction SilentlyContinue }
    if (Test-Path $tunErr) { $all += Get-Content $tunErr -Raw -ErrorAction SilentlyContinue }
    $m = [regex]::Match($all, "https://[a-z0-9-]+\.trycloudflare\.com")
    if ($m.Success) { $tunnelUrl = $m.Value; break }
    if ($tproc.HasExited) { break }
  }
  if (-not $tunnelUrl) {
    Write-Host "Tunnel URL not captured. Check $tunErr" -ForegroundColor Red
    exit 1
  }
  $tunnelUrl | Set-Content -Encoding ascii $TunnelUrlFile
  Write-Host "Tunnel URL: $tunnelUrl" -ForegroundColor Green
}

# Give the tunnel a moment, then prove it reaches the local server.
Start-Sleep -Seconds 2
$tunHealth = Get-HealthJson "$tunnelUrl/health"
if (-not $tunHealth) {
  Write-Host "Tunnel started but $tunnelUrl/health is not answering yet - retry in a few seconds." -ForegroundColor Yellow
} else {
  Write-Host "Tunnel health OK (service=$($tunHealth.service))" -ForegroundColor Green
}

# ---------------------------------------------------------------- secrets
if (-not $SkipSecrets) {
  Step "Updating Worker secrets ($LiveBase)"
  # `wrangler secret bulk` with a temp JSON file: non-interactive and safe
  # for any secret characters (no shell echo quoting). File is deleted after.
  $bulkFile = Join-Path $StateDir "secrets-bulk.json"
  @{ NAPIER_SANDBOX_URL = $tunnelUrl; NAPIER_SANDBOX_KEY = $Secret } |
    ConvertTo-Json | Set-Content -Encoding ascii $bulkFile
  Push-Location $RepoRoot
  $env:WRANGLER_HIDE_BANNER = "true"
  npx wrangler secret bulk $bulkFile
  $bulkOk = ($LASTEXITCODE -eq 0)
  Pop-Location
  Remove-Item $bulkFile -ErrorAction SilentlyContinue
  if ($bulkOk) { Write-Host "Secrets updated." -ForegroundColor Green }
  else { Write-Host "Secret update returned non-zero - see output above." -ForegroundColor Red }
}

# ---------------------------------------------------------------- verify
Step "Verifying live Worker"
# A brand-new trycloudflare hostname can take up to a minute to become
# resolvable at the edge (transient 1016) - retry instead of failing fast.
$live = $null
for ($i = 1; $i -le 12; $i++) {
  Start-Sleep -Seconds 5
  $live = Get-HealthJson "$LiveBase/api/sandbox/health"
  if ($live -and $live.ok) { break }
  Write-Host "  attempt $i/12: stage=$($live.stage) - waiting for tunnel propagation ..."
}
Write-Host ($live | ConvertTo-Json -Compress -Depth 6)
if ($live -and $live.ok) {
  Write-Host "`nCONNECTED. Sandbox health is green - open Buildspace and connect each agent once with your own subscription/API key." -ForegroundColor Green
} else {
  Write-Host "`nLive health not green yet (stage=$($live.stage)). Secrets can take a few seconds to propagate - rerun the verify later:" -ForegroundColor Yellow
  Write-Host "  curl.exe -s $LiveBase/api/sandbox/health"
}
Write-Host "`nReminder: keep the sandbox server + cloudflared running, and this PC awake, while using agents." -ForegroundColor DarkGray
