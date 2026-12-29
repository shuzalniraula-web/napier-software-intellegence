<#
.SYNOPSIS
  Runs the Napier Build Space sandbox on THIS PC (no Fly.io):
  Docker container + Cloudflare quick tunnel + Worker secrets.

.DESCRIPTION
  Builds sandbox/Dockerfile, runs it detached with the persistent
  napier-homes volume, exposes it over an HTTPS/WSS quick tunnel
  (cloudflared), and points the Napier Worker at it by setting
  PTY_JWT_SECRET + PTY_PUBLIC_URL via `wrangler secret bulk`.
  A fresh secret + tunnel URL are generated each run and pushed to the
  Worker, so re-running after a reboot is all it takes to reconnect.
  Per-user homes (~/.claude, ~/.codex, workspace) persist in the volume
  across restarts and reboots.

  The PC must stay on (and Docker Desktop running) while Build Space is
  in use. Stop everything with:  .\sandbox\run-local.ps1 -Stop

.EXAMPLE
  .\sandbox\run-local.ps1
  .\sandbox\run-local.ps1 -Port 18181
  .\sandbox\run-local.ps1 -Stop
#>
param(
  [int]$Port = 18181,
  [switch]$Stop
)

$PSNativeCommandUseErrorActionPreference = $false
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Container = "napier-buildspace-local"
$Volume = "napier-homes"
$PidFile = Join-Path $env:TEMP "napier-buildspace-tunnel.pid"
$LogFile = Join-Path $env:TEMP "napier-buildspace-tunnel.log"

function Stop-Local {
  if (Test-Path $PidFile) {
    $tunnelPid = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($tunnelPid) { Stop-Process -Id $tunnelPid -Force -ErrorAction SilentlyContinue }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
    Write-Host "tunnel stopped (pid $tunnelPid)"
  }
  docker rm -f $Container 2>$null | Out-Null
  Write-Host "container $Container removed (volume $Volume kept)"
}

if ($Stop) { Stop-Local; return }

Set-Location $RepoRoot
Stop-Local

# 1. Build (cached layers make reruns fast).
Write-Host "Building sandbox image..."
docker build -f sandbox/Dockerfile -t napier-buildspace . | Select-Object -Last 2
if ($LASTEXITCODE -ne 0) { throw "docker build failed" }

# 2. Fresh shared secret for this run (never printed, never committed).
$bytes = New-Object byte[] 32
$rng = New-Object Security.Cryptography.RNGCryptoServiceProvider
$rng.GetBytes($bytes)
$secret = -join ($bytes | ForEach-Object { $_.ToString("x2") })

# 3. Run the container detached on the persistent volume.
docker volume create $Volume | Out-Null
docker run -d --restart unless-stopped --name $Container `
  -e PTY_SHARED_SECRET=$secret `
  -v "${Volume}:/home/napier/users" `
  -p "${Port}:8080" napier-buildspace | Out-Null
if ($LASTEXITCODE -ne 0) { throw "docker run failed" }

# 4. Wait for the bridge health endpoint.
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try {
    $r = Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 3
    if ($r.ok) { $healthy = $true; break }
  } catch {}
}
if (-not $healthy) { throw "bridge did not become healthy on port $Port (docker logs $Container)" }
Write-Host "bridge healthy on http://127.0.0.1:$Port"

# 5. Expose via Cloudflare quick tunnel (HTTPS/WSS the browser accepts).
# Launched through WMI so it survives this shell exiting (Start-Process
# children can be reaped with the parent session on some hosts).
if (Test-Path $LogFile) { Remove-Item $LogFile -Force }
$cloudflared = (Get-Command cloudflared -ErrorAction Stop).Source
$cmdLine = "`"$cloudflared`" tunnel --url http://localhost:$Port --logfile `"$LogFile`""
$created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine }
if ($created.ReturnValue -ne 0) { throw "failed to launch cloudflared (WMI return $($created.ReturnValue))" }
$tunnel = Get-Process -Id $created.ProcessId
$tunnel.Id | Set-Content $PidFile
$publicUrl = $null
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $LogFile) {
    $match = Select-String -Path $LogFile -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" -AllMatches | Select-Object -First 1
    if ($match) { $publicUrl = $match.Matches[0].Value; break }
  }
}
if (-not $publicUrl) { throw "tunnel did not publish a URL (see $LogFile)" }
Write-Host "public tunnel: $publicUrl"

# 6. Point the Napier Worker at this PC with the same secret (bulk = exact values).
$bulkFile = Join-Path $env:TEMP "napier-buildspace-secrets.json"
@{ PTY_JWT_SECRET = $secret; PTY_PUBLIC_URL = $publicUrl } | ConvertTo-Json | Set-Content $bulkFile
try {
  npx wrangler secret bulk $bulkFile | Select-Object -Last 3
  if ($LASTEXITCODE -ne 0) { throw "wrangler secret bulk failed" }
} finally {
  Remove-Item $bulkFile -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "Build Space is live from this PC:"
Write-Host "  container : $Container (restart: unless-stopped, volume: $Volume)"
Write-Host "  tunnel    : $publicUrl (pid $($tunnel.Id))"
Write-Host "  worker    : PTY_JWT_SECRET + PTY_PUBLIC_URL updated"
Write-Host "Open Napier -> Graph -> Build Space. Stop with: .\sandbox\run-local.ps1 -Stop"
