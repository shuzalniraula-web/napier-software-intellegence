# One-command start for the local Napier backend (Windows PowerShell).
#
# What this does, end to end, free forever on your own PC:
#   1. Ensures prerequisites (Docker mode: Docker Desktop; Native mode:
#      cargo + git + node, installed via winget when missing).
#   2. Creates .env and generates SANDBOX_SHARED_SECRET if needed.
#   3. Starts the backend (Rust sandbox server + Go sidecar in Docker
#      mode; the Rust binary directly in Native mode), localhost only.
#   4. Opens a Cloudflare Tunnel (quick tunnel by default) and reads
#      the public URL from its output.
#   5. Sets NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY secrets on the main
#      Cloudflare worker, so the website talks to YOUR machine.
#   6. Verifies the tunnel serves /health, then keeps server + tunnel
#      running in the background (PIDs in server.pid / tunnel.pid).
#
# Usage (from this directory):
#   .\start.ps1                      Docker mode (default, same image as prod)
#   .\start.ps1 -Native              Native mode: no Docker at all - builds the
#                                    Rust server with cargo and runs it directly.
#                                    Fastest first run on a dev machine.
#   .\start.ps1 -NoBuild             reuse the already-built backend
#   .\start.ps1 -TunnelUrl https://backend.example.com
#                                    named tunnel already running elsewhere;
#                                    skip starting cloudflared, just wire it
#   .\start.ps1 -InstallAutostart    also register a logon task so the backend
#                                    + tunnel (and secret refresh) happen
#                                    automatically after every reboot/login
#   .\start.ps1 -Stop                stop tunnel + backend
#
# Quick-tunnel URLs change on every restart - that is fine: re-running
# this script (manually or via the autostart task) always re-sets the
# worker secrets to the current URL. Your PC must stay on (and online)
# while agent runs execute; autostart covers reboot/login recovery.
#
# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 misreads
# UTF-8 punctuation (em dashes etc.) saved without a BOM and fails.
param(
  [switch]$NoBuild,
  [switch]$Stop,
  [switch]$Native,
  [switch]$InstallAutostart,
  [string]$TunnelUrl = ""
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$RepoRoot = Split-Path $PSScriptRoot -Parent
$PidFile = Join-Path $PSScriptRoot "tunnel.pid"
$ServerPidFile = Join-Path $PSScriptRoot "server.pid"
$OutLog = Join-Path $PSScriptRoot "tunnel.log"
$ErrLog = Join-Path $PSScriptRoot "tunnel.err.log"
$ServerOutLog = Join-Path $PSScriptRoot "server.log"
$ServerErrLog = Join-Path $PSScriptRoot "server.err.log"

function Refresh-Path {
  $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $env:Path = @($machinePath, $userPath) -ne $null -join ";"
}

function Stop-PidFile($file, $label) {
  if (Test-Path $file) {
    $oldPid = (Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
    if ($oldPid) {
      $proc = Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue
      if ($proc) {
        Write-Host "Stopping previous $label (PID $oldPid)..."
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      }
    }
    Remove-Item $file -Force -ErrorAction SilentlyContinue
  }
}

function Read-EnvValue($name) {
  $envPath = Join-Path $PSScriptRoot ".env"
  if (-not (Test-Path $envPath)) { return "" }
  foreach ($line in (Get-Content $envPath)) {
    if ($line -match ('^\s*' + $name + '\s*=\s*(\S+)\s*$')) { return $Matches[1].Trim() }
  }
  return ""
}

function Install-Autostart {
  $scriptPath = Join-Path $PSScriptRoot "start.ps1"
  $modeArgs = "-NoBuild"
  if ($Native) { $modeArgs += " -Native" }
  if ($TunnelUrl) { $modeArgs += " -TunnelUrl $TunnelUrl" }
  $argLine = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`" $modeArgs"
  try {
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $argLine
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 365)
    Register-ScheduledTask -TaskName "NapierLocalBackend" -Action $action -Trigger $trigger -Settings $settings -Description "Napier local sandbox backend + tunnel (local-backend/start.ps1)" -Force | Out-Null
    Write-Host "Autostart installed: scheduled task 'NapierLocalBackend' runs at every logon (backend + tunnel + secret refresh)."
    return
  } catch {
    Write-Host "Scheduled task registration failed ($($_.Exception.Message)); falling back to Startup folder shortcut..."
  }
  try {
    $startupDir = [Environment]::GetFolderPath("Startup")
    $lnk = Join-Path $startupDir "NapierLocalBackend.lnk"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($lnk)
    $shortcut.TargetPath = "powershell.exe"
    $shortcut.Arguments = $argLine
    $shortcut.WorkingDirectory = $PSScriptRoot
    $shortcut.Save()
    Write-Host "Autostart installed: Startup shortcut $lnk"
  } catch {
    throw "Could not install autostart task or shortcut: $($_.Exception.Message). Add start.ps1 (with -Native if wanted) to shell:startup manually."
  }
}

if ($Stop) {
  Stop-PidFile $PidFile "tunnel"
  Stop-PidFile $ServerPidFile "native server"
  if (Get-Command docker -ErrorAction SilentlyContinue) {
    Write-Host "Stopping backend container..."
    docker compose down
  }
  Write-Host "Stopped. (Workspaces kept; Docker volume wipe: docker compose down -v)"
  return
}

Write-Host "== Napier local backend setup (mode: $(if ($Native) { 'Native (no Docker)' } else { 'Docker' })) =="

# --- .env + shared secret (both modes) --------------------------------------
$envPath = Join-Path $PSScriptRoot ".env"
if (-not (Test-Path $envPath)) {
  Copy-Item (Join-Path $PSScriptRoot ".env.example") $envPath
  Write-Host "Created .env from .env.example"
}
$envLines = Get-Content $envPath
$secret = ""
foreach ($line in $envLines) {
  if ($line -match '^\s*SANDBOX_SHARED_SECRET\s*=\s*(\S+)\s*$') { $secret = $Matches[1].Trim() }
}
if (-not $secret) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $secret = -join ($bytes | ForEach-Object { '{0:x2}' -f $_ })
  $newLines = @()
  $replaced = $false
  foreach ($line in $envLines) {
    if ($line -match '^\s*SANDBOX_SHARED_SECRET\s*=') {
      $newLines += "SANDBOX_SHARED_SECRET=$secret"
      $replaced = $true
    } else {
      $newLines += $line
    }
  }
  if (-not $replaced) { $newLines += "SANDBOX_SHARED_SECRET=$secret" }
  Set-Content -Path $envPath -Value $newLines -Encoding ASCII
  Write-Host "Generated SANDBOX_SHARED_SECRET in .env (64 hex chars). Keep .env private - never commit it."
} else {
  Write-Host "Using existing SANDBOX_SHARED_SECRET from .env"
}

# --- Backend ------------------------------------------------------------------
if ($Native) {
  # Native mode: cargo + git + node on the host, binary run directly.
  Write-Host "Native mode: checking cargo, git, node..."
  $cargoExe = $null
  if (Get-Command cargo -ErrorAction SilentlyContinue) {
    $cargoExe = (Get-Command cargo).Source
  } elseif (Test-Path "$env:USERPROFILE\.cargo\bin\cargo.exe") {
    $cargoExe = "$env:USERPROFILE\.cargo\bin\cargo.exe"
    $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
  } else {
    Write-Host "cargo not found. Installing Rustup via winget (per-user, one-time)..."
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      throw "winget is not available. Install Rust manually from https://rustup.rs then re-run .\start.ps1 -Native"
    }
    winget install -e --id Rustlang.Rustup --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (Get-Command cargo -ErrorAction SilentlyContinue) { $cargoExe = (Get-Command cargo).Source }
    elseif (Test-Path "$env:USERPROFILE\.cargo\bin\cargo.exe") { $cargoExe = "$env:USERPROFILE\.cargo\bin\cargo.exe" }
    if (-not $cargoExe) { throw "Rustup installed but cargo is still not on PATH. Open a NEW PowerShell window and re-run .\start.ps1 -Native" }
    $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
  }
  Write-Host "cargo OK: $cargoExe"

  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "git not found. Installing via winget..."
    winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "git still not found after install. Open a NEW PowerShell window and re-run." }
  }
  Write-Host "git OK."

  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "npm not found. Installing Node.js LTS via winget..."
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "npm still not found after install. Open a NEW PowerShell window and re-run." }
  }
  Write-Host "node/npm OK."

  # Agent CLIs (same set the Docker image installs). Cursor's official CLI
  # has no Windows npm package, so Cursor sessions stay Docker-mode only.
  $cliPackages = @{
    "claude"  = "@anthropic-ai/claude-code"
    "codex"   = "@openai/codex"
    "opencode" = "opencode-ai"
    "gemini"  = "@google/gemini-cli"
    "qwen"    = "@qwen-code/qwen-code"
  }
  $missing = @()
  foreach ($cmdName in $cliPackages.Keys) {
    if (-not (Get-Command $cmdName -ErrorAction SilentlyContinue)) { $missing += $cliPackages[$cmdName] }
  }
  if ($missing.Count -gt 0) {
    Write-Host "Installing missing agent CLIs globally: $($missing -join ', ')"
    npm install -g $missing
    if ($LASTEXITCODE -ne 0) {
      Write-Host "WARNING: agent CLI install returned an error - agent runs will fail closed for missing CLIs, gates still work."
    }
  }
  Write-Host "Note: cursor-agent has no official Windows npm package, so Cursor sessions are unavailable in Native mode (use Docker mode for Cursor)."

  $serverExe = Join-Path $RepoRoot "napier-worker\target\release\napier-issues-serve.exe"
  if ((-not $NoBuild) -or (-not (Test-Path $serverExe))) {
    Write-Host "Building the Rust server (release). First build can take a few minutes; later builds are incremental..."
    Push-Location (Join-Path $RepoRoot "napier-worker")
    try {
      & $cargoExe build --release -p napier-issues-serve
      if ($LASTEXITCODE -ne 0) { throw "cargo build failed. See output above." }
    } finally { Pop-Location }
  }
  if (-not (Test-Path $serverExe)) { throw "Server binary not found at $serverExe after build." }

  # Workspace directory: use %LOCALAPPDATA% to avoid OneDrive sync locking .git files.
  # Falls back to local-backend directory if LOCALAPPDATA is not set or not writable.
  $napierLocalAppData = Join-Path $env:LOCALAPPDATA "napier"
  $workspacesDir = Join-Path $napierLocalAppData "workspaces"
  try {
    New-Item -ItemType Directory -Force -Path $workspacesDir -ErrorAction Stop | Out-Null
    Write-Host "Workspaces: $workspacesDir (outside OneDrive to avoid .git file locks)"
  } catch {
    $workspacesDir = Join-Path $PSScriptRoot "workspaces"
    New-Item -ItemType Directory -Force -Path $workspacesDir -ErrorAction Stop | Out-Null
    Write-Host "Workspaces: $workspacesDir (fallback, OneDrive may lock .git files)"
  }
  $env:PORT = "8080"
  $env:SANDBOX_SHARED_SECRET = $secret
  $env:CLAUDE_WORKSPACES_DIR = $workspacesDir
  $env:GO_BACKEND_BIN = ""
  foreach ($key in @("GITHUB_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "CURSOR_API_KEY")) {
    $value = Read-EnvValue $key
    if ($value) { Set-Item -Path "Env:$key" -Value $value }
  }
  Stop-PidFile $ServerPidFile "native server"
  $portFree = $true
  $portListener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, 8080)
  try { $portListener.Start() } catch { $portFree = $false } finally { $portListener.Stop() }
  if (-not $portFree) {
    throw "Port 8080 is already in use - likely a previous backend (e.g. the Docker napier-backend container publishing 127.0.0.1:8080 with an OLD secret, which would silently shadow this server). Stop it first: docker stop napier-backend   (or run without -Native to use Docker mode), then re-run."
  }
  Remove-Item $ServerOutLog -Force -ErrorAction SilentlyContinue
  Remove-Item $ServerErrLog -Force -ErrorAction SilentlyContinue
  Write-Host "Starting native server..."
  $serverProc = Start-Process -FilePath $serverExe -WorkingDirectory $PSScriptRoot `
    -RedirectStandardOutput $ServerOutLog -RedirectStandardError $ServerErrLog `
    -PassThru -WindowStyle Hidden
  Set-Content -Path $ServerPidFile -Value $serverProc.Id -Encoding ASCII

  Write-Host "Waiting for /health..."
  $deadline = (Get-Date).AddMinutes(2)
  $healthy = $false
  while ((Get-Date) -lt $deadline) {
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5
      if ($health.ok) { $healthy = $true; break }
    } catch { Start-Sleep -Seconds 2 }
    if ($serverProc.HasExited) { break }
  }
  if (-not $healthy) {
    throw "Native server did not become healthy. Check server.err.log in this folder."
  }
  Write-Host "Native backend healthy at http://127.0.0.1:8080"
} else {
  # Docker mode: same image as production.
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker not found. Installing Docker Desktop via winget (one-time, may ask for admin)..."
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      throw "winget is not available. Install Docker Desktop manually: https://www.docker.com/products/docker-desktop/ then re-run this script. (Or use -Native to skip Docker entirely.)"
    }
    winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
    throw "Docker Desktop installed. Open Docker Desktop once (wait for the whale icon to settle), then re-run .\start.ps1"
  }
  $dockerOk = $false
  try { docker info *> $null; if ($LASTEXITCODE -ne 0) { } else { $dockerOk = $true } } catch { $dockerOk = $false }
  if (-not $dockerOk) {
    $dockerExe = "C:\Program Files\Docker\Docker Desktop\Docker Desktop.exe"
    if (Test-Path $dockerExe) {
      Write-Host "Docker Desktop is not running. Starting it (can take a minute)..."
      Start-Process $dockerExe
      $waitDeadline = (Get-Date).AddMinutes(3)
      while ((Get-Date) -lt $waitDeadline) {
        try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true; break } } catch { }
        Start-Sleep -Seconds 5
      }
    }
    if (-not $dockerOk) {
      throw "Docker daemon is not responding. Open Docker Desktop, wait until it is running, then re-run .\start.ps1"
    }
  }
  Write-Host "Docker OK."

  # Set CLAUDE_WORKSPACES_DIR for Docker mode too (volume is /data/workspaces per docker-compose.yml)
  # Note: Docker volume is persistent; native mode uses %LOCALAPPDATA%\napier\workspaces
  $env:CLAUDE_WORKSPACES_DIR = ""
  
  Write-Host "Starting backend (Rust + Go + agent CLIs)..."
  if ($NoBuild) {
    docker compose up -d
  } else {
    Write-Host "First build can take 10-20 minutes (Rust release + agent CLIs). Later starts are seconds."
    docker compose up -d --build
  }
  if ($LASTEXITCODE -ne 0) { throw "docker compose up failed. Logs: docker compose logs -f napier-backend" }

  Write-Host "Waiting for /health..."
  $deadline = (Get-Date).AddMinutes(5)
  $healthy = $false
  while ((Get-Date) -lt $deadline) {
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5
      if ($health.ok) { $healthy = $true; break }
    } catch { Start-Sleep -Seconds 3 }
  }
  if (-not $healthy) {
    throw "Backend did not become healthy. Check: docker compose logs -f napier-backend"
  }
  Write-Host "Backend healthy at http://127.0.0.1:8080"
}

# --- Tunnel -------------------------------------------------------------------
$tunnelUrl = $TunnelUrl.Trim().TrimEnd('/')
if ($tunnelUrl) {
  Write-Host "Using provided tunnel URL: $tunnelUrl (not starting cloudflared)"
} else {
  $cf = Join-Path $PSScriptRoot "tools\cloudflared.exe"
  if (-not (Test-Path $cf)) {
    $fromPath = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($fromPath) {
      $cf = $fromPath.Source
    } else {
      Write-Host "cloudflared not found. Downloading portable binary to tools\ (no admin needed)..."
      New-Item -ItemType Directory -Force -Path (Split-Path $cf -Parent) | Out-Null
      Invoke-WebRequest -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $cf
    }
  }
  & $cf --version | Out-Null
  Stop-PidFile $PidFile "tunnel"
  Remove-Item $OutLog -Force -ErrorAction SilentlyContinue
  Remove-Item $ErrLog -Force -ErrorAction SilentlyContinue
  Write-Host "Starting Cloudflare quick tunnel..."
  $tunnelProc = Start-Process -FilePath $cf `
    -ArgumentList @("tunnel", "--url", "http://localhost:8080") `
    -WorkingDirectory $PSScriptRoot `
    -RedirectStandardOutput $OutLog `
    -RedirectStandardError $ErrLog `
    -PassThru -WindowStyle Hidden
  Set-Content -Path $PidFile -Value $tunnelProc.Id -Encoding ASCII
  $tunnelUrl = ""
  $tunnelDeadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $tunnelDeadline) {
    foreach ($logFile in @($OutLog, $ErrLog)) {
      if (Test-Path $logFile) {
        $content = Get-Content $logFile -Raw -ErrorAction SilentlyContinue
        if ($content -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $tunnelUrl = $Matches[0]; break }
      }
    }
    if ($tunnelUrl) { break }
    if ($tunnelProc.HasExited) { break }
    Start-Sleep -Seconds 2
  }
  if (-not $tunnelUrl) {
    throw "Could not read the tunnel URL from cloudflared output. See tunnel.log / tunnel.err.log in this folder."
  }
  Write-Host "Tunnel URL: $tunnelUrl"
}

# --- Wire the website ---------------------------------------------------------
Write-Host "Setting worker secrets (NAPIER_SANDBOX_URL / NAPIER_SANDBOX_KEY)..."
Push-Location $RepoRoot
try {
  $tunnelUrl | npx wrangler secret put NAPIER_SANDBOX_URL
  if ($LASTEXITCODE -ne 0) { throw "wrangler secret put NAPIER_SANDBOX_URL failed - are you logged in? Run: npx wrangler login" }
  $secret | npx wrangler secret put NAPIER_SANDBOX_KEY
  if ($LASTEXITCODE -ne 0) { throw "wrangler secret put NAPIER_SANDBOX_KEY failed - are you logged in? Run: npx wrangler login" }
} finally {
  Pop-Location
}
Write-Host "Worker secrets set. No redeploy needed - secrets apply immediately."

# --- Verify through the tunnel ------------------------------------------------
Write-Host "Verifying the tunnel serves /health..."
$verified = $false
$verifyDeadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $verifyDeadline) {
  try {
    $remote = Invoke-RestMethod -Uri "$tunnelUrl/health" -TimeoutSec 10
    if ($remote.ok) { $verified = $true; break }
  } catch { Start-Sleep -Seconds 3 }
}
if (-not $verified) {
  throw "Tunnel is up but $tunnelUrl/health did not answer ok. Check tunnel.err.log - the backend itself is healthy locally."
}

# --- Optional autostart ---------------------------------------------------------
if ($InstallAutostart) {
  Install-Autostart
}

Write-Host ""
Write-Host "== Napier backend is LIVE on your machine =="
Write-Host "  Sandbox URL (on the worker): $tunnelUrl"
Write-Host "  Verify in the website: Buildspace -> Run free, or an Issues detail -> Create fix plan is local; agent runs hit this machine."
Write-Host "  Keep this PC on + online while runs execute."
if ($Native) {
  Write-Host "  Logs: server.log / server.err.log in this folder."
} else {
  Write-Host "  Logs: docker compose logs -f napier-backend"
}
Write-Host "  Stop everything:  .\start.ps1 -Stop"
Write-Host "  Note: quick-tunnel URL changes on restart - just re-run .\start.ps1 and secrets refresh automatically. -InstallAutostart does this for you at every logon."
