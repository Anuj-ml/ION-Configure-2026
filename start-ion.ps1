# ION Swarm Mobility — 1-click startup
# Usage: .\start-ion.ps1
# Starts simulator (8001), ws-bridge (8000), agent (8002), and opens the web UI (5173)

$root = $PSScriptRoot
Set-Location $root

# Check .env
if (-not (Test-Path ".env")) {
    Write-Host "[ION] ERROR: .env not found. Copy .env.example and fill in credentials." -ForegroundColor Red
    exit 1
}

Write-Host "[ION] Starting simulator on :8001..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
    "Set-Location '$root'; .\.venv\Scripts\python.exe services/simulator/main.py" `
    -WindowStyle Normal

Start-Sleep 1

Write-Host "[ION] Starting ws-bridge on :8000..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
    "Set-Location '$root'; .\.venv\Scripts\python.exe services/ws-bridge/main.py" `
    -WindowStyle Normal

Start-Sleep 1

Write-Host "[ION] Starting ION Agent on :8002..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
    "Set-Location '$root'; .\.venv\Scripts\python.exe services/agent/main.py" `
    -WindowStyle Normal

Start-Sleep 1

Write-Host "[ION] Starting Vite dev server on :5173..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", `
    "Set-Location '$root'; npm.cmd --prefix apps/web run dev -- --port 5173 --strictPort" `
    -WindowStyle Normal

Start-Sleep 3

Write-Host "[ION] Opening browser..." -ForegroundColor Green
Start-Process "http://localhost:5173/"

Write-Host "[ION] All services started. Close the terminal windows to stop." -ForegroundColor Green
