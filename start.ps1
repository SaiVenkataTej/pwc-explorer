$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

if (-not (Test-Path "frontend\dist\index.html")) {
    Write-Host "Building frontend production bundle..." -ForegroundColor Cyan
    Push-Location frontend
    npm run build
    Pop-Location
}

Write-Host "Starting PWC Explorer on http://127.0.0.1:8000 ..." -ForegroundColor Green
& ".\venv\Scripts\python.exe" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
