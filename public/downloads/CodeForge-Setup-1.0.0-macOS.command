#!/usr/bin/env bash
# CodeForge Desktop v1.0.0 — macOS Setup & .dmg/.app Builder
set -euo pipefail

INSTALL_DIR="$HOME/Applications/CodeForge-Source"
ARCHIVE="/tmp/CodeForge-1.0.0-source.tar.gz"
SOURCE_URL="http://localhost:3000/downloads/CodeForge-1.0.0-source.tar.gz"

echo "=== CodeForge v1.0.0 macOS Desktop Setup ==="

if ! xcode-select -p >/dev/null 2>&1; then
  echo "Xcode Command Line Tools are required. Launching installer..."
  xcode-select --install || true
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Installing Node.js via Homebrew..."
    brew install node
  else
    echo "Please install Node.js 20+ (https://nodejs.org) or Homebrew first." >&2
    exit 1
  fi
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain (rustup)..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

mkdir -p "$INSTALL_DIR"
echo "Downloading CodeForge Desktop source bundle..."
curl -fL "$SOURCE_URL" -o "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"

cd "$INSTALL_DIR"
npm install
npm run tauri:build

echo "Build complete! macOS .app and .dmg bundles are located at:"
echo "  $INSTALL_DIR/src-tauri/target/release/bundle"
