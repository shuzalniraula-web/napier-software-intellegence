# Napier sandbox watchdog — keeps the Buildspace agent loop alive.
#
# Why: local hosting uses a Cloudflare QUICK tunnel, which Cloudflare
# expires server-side without warning ("Unauthorized: Tunnel not found"
# while cloudflared keeps retrying). The live site then fails every
# agent connect with HTTP 1016 even though the local sandbox is healthy.
# This loop polls the public sandbox health endpoint; when it reports
# dns_or_proxy/network (or is unreachable), it reruns the connect script
# — which restarts the tunnel, repoints the Worker secrets, and
# verifies — then resumes watching. One instance at a time (pid file).
#
# Run:  powershell -File scripts\watch-sandbox.ps1
# Stop: stop the process recorded in %TEMP%\napier-sandbox\watchdog.pid
# Log:  %TEMP%\napier-sandbox\watchdog.log

param(
  [int]$IntervalSeconds = 60,
  [string]$WorkerHealthUrl = "https://napier-software-intelligence.shuzalniraula.workers.dev/api/sandbox/health"
)

$StateDir = Join-Path $env:TEMP "napier-sandbox"
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
$PidFile = Join-Path $StateDir "watchdog.pid"
$LogFile = Join-Path $StateDir "watchdog.log"
$SecretFile = Join-Path $StateDir "sandbox-secret.txt"
$ConnectScript = Join-Path $PSScriptRoot "connect-local-sandbox.ps1"

if (Test-Path $PidFile) {
  $oldPid = (Get-Content $PidFile -Raw).Trim()
  if ($oldPid -match '^\d+$' -and (Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue)) {
    Write-Host "Watchdog already running (PID $oldPid). Exiting."
    exit 0
  }
}
$PID | Set-Content -Encoding ascii $PidFile

function Log($msg) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
  Write-Host $line
  Add-Content -Path $LogFile -Value $line -Encoding ascii
}

Log "watchdog started (interval ${IntervalSeconds}s, pid $PID)"
$consecutiveBad = 0
while ($true) {
  $stage = "unknown"
  try {
    $health = Invoke-RestMethod -Uri $WorkerHealthUrl -TimeoutSec 20 -ErrorAction Stop
    if ($health.stage) { $stage = [string]$health.stage }
    elseif ($health.ok) { $stage = "ready" }
  } catch {
    $stage = "unreachable"
  }

  if ($stage -eq "ready") {
    if ($consecutiveBad -gt 0) { Log "sandbox healthy again ($stage)" }
    $consecutiveBad = 0
  } elseif ($stage -in @("dns_or_proxy", "network", "unreachable", "unknown")) {
    $consecutiveBad++
    Log "sandbox stage=$stage (bad check $consecutiveBad)"
    if ($consecutiveBad -ge 2) {
      $secret = ""
      if (Test-Path $SecretFile) { $secret = (Get-Content $SecretFile -Raw).Trim() }
      if (-not $secret) { $secret = $env:NAPIER_SANDBOX_KEY }
      if (-not $secret) { $secret = $env:SANDBOX_SHARED_SECRET }
      if ($secret) {
        Log "running connect script to restore tunnel + Worker secrets..."
        try {
          & $ConnectScript -Secret $secret *>> $LogFile
          Log "connect script finished"
        } catch {
          Log "connect script failed: $($_.Exception.Message)"
        }
      } else {
        Log "no sandbox secret available (run connect-local-sandbox once with -Secret); cannot auto-recover"
      }
      $consecutiveBad = 0
    }
  } else {
    # not_configured / auth / cli_missing / upstream_error: a human or a
    # config change is needed; reconnecting the tunnel won't fix these.
    if ($consecutiveBad -eq 0) { Log "sandbox stage=$stage (needs attention, not auto-reconnect)" }
    $consecutiveBad = 0
  }
  Start-Sleep -Seconds $IntervalSeconds
}
