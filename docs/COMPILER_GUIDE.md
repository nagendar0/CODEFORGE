# Compiler & Runtime Installation Guide

CodeForge never silently simulates missing compilers. When a runtime is unavailable on your machine, CodeForge marks it as **Not installed** and displays the missing dependency.

## Systems Programming

| Language | Binary Probed | Windows | Linux (Debian/Ubuntu / Fedora) | macOS |
|---|---|---|---|---|
| **C** | `gcc`, `clang`, `cc` | Install MSYS2 (`pacman -S mingw-w64-ucrt-x86_64-gcc`) or LLVM | `sudo apt install build-essential` / `sudo dnf install gcc` | `xcode-select --install` |
| **C++** | `g++`, `clang++`, `c++` | MSYS2 `mingw-w64-ucrt-x86_64-gcc` or Visual Studio C++ | `sudo apt install g++` / `sudo dnf install gcc-c++` | `xcode-select --install` |
| **Rust** | `rustc` | `winget install Rustlang.Rustup` | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` | `brew install rust` |
| **Go** | `go` | `winget install GoLang.Go` | `sudo apt install golang-go` | `brew install go` |
| **Zig** | `zig` | `winget install zig.zig` | `sudo snap install zig --classic --beta` | `brew install zig` |

## General Programming

| Language | Binary Probed | Windows | Linux | macOS |
|---|---|---|---|---|
| **Python** | `python3`, `python` | `winget install Python.Python.3.12` | `sudo apt install python3` | `brew install python` |
| **Java** | `javac` + `java` | `winget install EclipseAdoptium.Temurin.21.JDK` | `sudo apt install default-jdk` | `brew install openjdk@21` |
| **C#** | `dotnet` | `winget install Microsoft.DotNet.SDK.8` | `sudo apt install dotnet-sdk-8.0` | `brew install --cask dotnet-sdk` |
| **PHP** | `php` | `winget install PHP.PHP` | `sudo apt install php-cli` | `brew install php` |
| **Ruby** | `ruby` | `winget install RubyInstallerTeam.Ruby.3.3` | `sudo apt install ruby-full` | `brew install ruby` |
| **Kotlin** | `kotlinc` | Scoop `scoop install kotlin` | SDKMAN `sdk install kotlin` | `brew install kotlin` |
| **Swift** | `swift` | Swift.org Windows installer | Swift.org Linux tarball | `xcode-select --install` |
| **Dart** | `dart` | `choco install dart-sdk` | Dart APT repo | `brew tap dart-lang/dart && brew install dart` |

## Custom Executable Paths

If a compiler is installed outside your system `PATH` (for example, a portable MinGW or custom Python virtualenv), open **Runtimes → Configure / Install** and enter the full path to the executable. CodeForge validates that the file exists and caches its detected version.
