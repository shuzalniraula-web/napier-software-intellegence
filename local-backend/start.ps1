# One-command start for the local Napier backend (Windows PowerShell).
# Usage (from this directory):  .\start.ps1            (builds if needed, starts backend + tunnel)
#                               .\start.ps1 -NoBuild   (skip rebuild)
# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 misreads UTF-8
# punctuation (em dashes etc.) saved without a BOM and fails to parse.
param([switch]$NoBuild)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".env")) {
  throw "Missing .env - copy .env.example to .env and set SANDBOX_SHARED_SECRET first (see README.md step 2)."
}

Write-Host "Starting Napier backend (Rust + Go)..."
if ($NoBuild) {
  docker compose up -d
} else {
  docker compose up -d --build
}

Write-Host "Waiting for /health..."
$deadline = (Get-Date).AddMinutes(3)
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

Write-Host "Starting Cloudflare Tunnel (Ctrl+C stops the tunnel; backend keeps running)..."
Write-Host "Quick tunnel mode: a random trycloudflare.com URL is printed below."
Write-Host "For a stable hostname, use the named tunnel in README.md step 4 instead:"
Write-Host "  cloudflared tunnel run napier-backend"
# Prefer a bundled standalone binary (no install/admin needed), else PATH.
$cf = Join-Path $PSScriptRoot "tools\cloudflared.exe"
if (Test-Path $cf) {
  & $cf tunnel --url http://localhost:8080
} else {
  cloudflared tunnel --url http://localhost:8080
}
