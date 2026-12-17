# CodeForge Desktop v1.0.0 — Windows Installer & Builder
# Offline-first Multi-Language IDE (Tauri 2 + Monaco + Local Compilers)
$ErrorActionPreference = "Stop"

$InstallDir = Join-Path $env:LOCALAPPDATA "CodeForge"
$SourceArchive = Join-Path $env:TEMP "CodeForge-1.0.0-source.tar.gz"
$SourceUrl = "http://localhost:3000/downloads/CodeForge-1.0.0-source.tar.gz"

Write-Host "=== CodeForge v1.0.0 Windows Desktop Setup ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installing Node.js LTS via winget..."
    winget install --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  } else {
    throw "Node.js 20+ is required. Install from https://nodejs.org and re-run this script."
  }
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Installing Rust toolchain via winget (needed for native Tauri binary)..."
    winget install --id Rustlang.Rustup --silent --accept-package-agreements --accept-source-agreements
  } else {
    throw "Rust toolchain is required. Install from https://rustup.rs and re-run this script."
  }
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "Downloading CodeForge Desktop source package..."
Invoke-WebRequest -Uri $SourceUrl -OutFile $SourceArchive

Write-Host "Extracting package into $InstallDir..."
tar -xzf $SourceArchive -C $InstallDir

Push-Location $InstallDir
try {
  Write-Host "Installing workspace packages..."
  npm install
  Write-Host "Building native Windows desktop installer (NSIS / MSI)..."
  npm run tauri:build
  Write-Host "Done! Installers are ready under $InstallDir\src-tauri\target\release\bundle" -ForegroundColor Green
} finally {
  Pop-Location
}
