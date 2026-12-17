#!/usr/bin/env bash
# CodeForge Desktop v1.0.0 — Linux Setup & .AppImage/.deb Builder
set -euo pipefail

INSTALL_DIR="$HOME/.local/share/codeforge-desktop"
ARCHIVE="/tmp/CodeForge-1.0.0-source.tar.gz"
SOURCE_URL="http://localhost:3000/downloads/CodeForge-1.0.0-source.tar.gz"

echo "=== CodeForge v1.0.0 Linux Desktop Setup ==="

if command -v apt-get >/dev/null 2>&1; then
  echo "Ensuring build and WebKitGTK dependencies (Debian/Ubuntu)..."
  sudo apt-get update
  sudo apt-get install -y build-essential curl g++ python3 libwebkit2gtk-4.1-dev libssl-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf install -y gcc-c++ python3 webkit2gtk4.1-devel openssl-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ not found. Installing via NodeSource or package manager..." >&2
  exit 1
fi

if ! command -v cargo >/dev/null 2>&1; then
  echo "Installing Rust toolchain..."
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

echo "Build complete! AppImage and .deb packages are located at:"
echo "  $INSTALL_DIR/src-tauri/target/release/bundle"
