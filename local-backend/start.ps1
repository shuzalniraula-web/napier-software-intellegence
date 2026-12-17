# One-command start for the local Napier backend (Windows PowerShell).
#
# What this does, end to end, free forever on your own PC:
#   1. Checks Docker Desktop and cloudflared (installs via winget /
#      portable download when missing).
#   2. Creates .env and generates SANDBOX_SHARED_SECRET if needed.
#   3. Builds + starts the backend container (Rust + Go + agent CLIs),
#      bound to 127.0.0.1 only.
#   4. Opens a Cloudflare Tunnel (quick tunnel by default) and reads
#      the public URL from its output.
#   5. Sets NAPIER_SANDBOX_URL + NAPIER_SANDBOX_KEY secrets on the main
#      Cloudflare worker, so the website talks to YOUR machine.
#   6. Verifies the tunnel serves /health, then keeps the tunnel
#      running in the background (PID in tunnel.pid).
#
# Usage (from this directory):
#   .\start.ps1                      full setup + start
#   .\start.ps1 -NoBuild             reuse the already-built image
#   .\start.ps1 -TunnelUrl https://backend.example.com
#                                    named tunnel already running elsewhere;
#                                    skip starting cloudflared, just wire it
#   .\start.ps1 -Stop                stop tunnel + backend
#
# Quick-tunnel URLs change on every restart - that is fine: re-running
# this script always re-sets the worker secrets to the current URL.
# Your PC must stay on (and online) while agent runs execute.
#
# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 misreads
# UTF-8 punctuation (em dashes etc.) saved without a BOM and fails.
param(
  [switch]$NoBuild,
  [switch]$Stop,
  [string]$TunnelUrl = ""
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$RepoRoot = Split-Path $PSScriptRoot -Parent
$PidFile = Join-Path $PSScriptRoot "tunnel.pid"
$OutLog = Join-Path $PSScriptRoot "tunnel.log"
$ErrLog = Join-Path $PSScriptRoot "tunnel.err.log"

function Stop-TunnelProcess {
  if (Test-Path $PidFile) {
    $oldPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
    if ($oldPid) {
      $proc = Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue
      if ($proc) {
        Write-Host "Stopping previous tunnel (PID $oldPid)..."
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  }
}

if ($Stop) {
  Stop-TunnelProcess
  Write-Host "Stopping backend..."
  docker compose down
  Write-Host "Stopped. (Workspaces volume kept; use 'docker compose down -v' to wipe it.)"
  return
}

Write-Host "== Napier local backend setup =="

# --- 1. Docker ------------------------------------------------------------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host "Docker not found. Installing Docker Desktop via winget (one-time, may ask for admin)..."
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "winget is not available. Install Docker Desktop manually: https://www.docker.com/products/docker-desktop/ then re-run this script."
  }
  winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
  throw "Docker Desktop installed. Open Docker Desktop once (wait for the whale icon to settle), then re-run .\start.ps1"
}
$dockerOk = $false
try { docker info *> $null; if ($LASTEXITCODE -eq 0) { $dockerOk = $true } } catch { $dockerOk = $false }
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

# --- 2. .env + shared secret ----------------------------------------------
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

# --- 3. Backend container ---------------------------------------------------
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

# --- 4. Tunnel --------------------------------------------------------------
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
  Stop-TunnelProcess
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

# --- 5. Wire the website ----------------------------------------------------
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

# --- 6. Verify through the tunnel -------------------------------------------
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

Write-Host ""
Write-Host "== Napier backend is LIVE on your machine =="
Write-Host "  Sandbox URL (on the worker): $tunnelUrl"
Write-Host "  Verify in the website: Buildspace -> Run free, or an Issues detail -> Create fix plan is local; agent runs hit this machine."
Write-Host "  Keep this PC on + online while runs execute. Tunnel PID: $(Get-Content $PidFile -ErrorAction SilentlyContinue)"
Write-Host "  Stop everything:  .\start.ps1 -Stop"
Write-Host "  Logs:             docker compose logs -f napier-backend"
Write-Host "  Note: quick-tunnel URL changes on restart - just re-run .\start.ps1 and secrets refresh automatically."
