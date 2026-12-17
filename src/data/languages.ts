import type { LanguageDefinition } from '../types/ide.ts';

export const LANGUAGE_CATEGORIES: { id: LanguageDefinition['category']; label: string }[] = [
  { id: 'systems', label: 'Systems' },
  { id: 'general', label: 'General' },
];

export const LANGUAGES: LanguageDefinition[] = [
  {
    id: 'c',
    name: 'C',
    shortName: 'C',
    category: 'systems',
    extension: '.c',
    defaultFilename: 'main.c',
    monacoLanguage: 'c',
    executionMode: 'compiled',
    aliases: ['c', 'c11', 'c17', 'gcc', 'clang', 'systems'],
    runtimeLabel: 'GCC / Clang',
    binaries: ['gcc', 'clang', 'cc'],
    defaultTimeoutMs: 10000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n5\n',
    starterCode: `#include <stdio.h>

int main(void) {
    char name[64];
    int count = 0;

    if (scanf("%63s", name) == 1 && scanf("%d", &count) == 1) {
        printf("Hello, %s! Squared count: %d\\n", name, count * count);
    } else {
        printf("Hello from C compiler!\\n");
    }
    return 0;
}
`,
    installGuide: {
      windows: 'Install MSYS2 (ucrt64) and run: pacman -S mingw-w64-ucrt-x86_64-gcc, or install LLVM/Clang or MSVC Build Tools.',
      linux: 'sudo apt update && sudo apt install -y build-essential (Debian/Ubuntu) or sudo dnf install gcc (Fedora).',
      macos: 'xcode-select --install (installs Apple Clang).',
    },
  },
  {
    id: 'cpp',
    name: 'C++',
    shortName: 'C++',
    category: 'systems',
    extension: '.cpp',
    defaultFilename: 'main.cpp',
    monacoLanguage: 'cpp',
    executionMode: 'compiled',
    aliases: ['cpp', 'c++', 'c++17', 'c++20', 'c++23', 'g++', 'clang++', 'systems'],
    runtimeLabel: 'G++ / Clang++',
    binaries: ['g++', 'clang++', 'c++'],
    defaultTimeoutMs: 10000,
    supportsFormatting: false,
    builtin: true,
    sampleInput: '',
    starterCode: `#include<bits/stdc++.h>
using namespace std;

int main() {
  // write your code here...
  return 0;
}
`,
    installGuide: {
      windows: 'Install MSYS2 (ucrt64) and run: pacman -S mingw-w64-ucrt-x86_64-gcc, or install LLVM / Visual Studio C++ workload.',
      linux: 'sudo apt update && sudo apt install -y g++ (Debian/Ubuntu) or sudo dnf install gcc-c++ (Fedora).',
      macos: 'xcode-select --install (installs clang++).',
    },
  },
  {
    id: 'rust',
    name: 'Rust',
    shortName: 'RS',
    category: 'systems',
    extension: '.rs',
    defaultFilename: 'main.rs',
    monacoLanguage: 'rust',
    executionMode: 'compiled',
    aliases: ['rust', 'rs', 'rustc', 'cargo', 'systems'],
    runtimeLabel: 'rustc',
    binaries: ['rustc'],
    defaultTimeoutMs: 15000,
    supportsFormatting: false,
    sampleInput: '42\n',
    starterCode: `use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);
    let trimmed = input.trim();

    if let Ok(n) = trimmed.parse::<i64>() {
        println!("Rust input: {} -> doubled: {}", n, n * 2);
    } else {
        println!("Hello from Rust!");
    }
}
`,
    installGuide: {
      windows: 'Download and run rustup-init.exe from https://rustup.rs or run: winget install Rustlang.Rustup',
      linux: 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh',
      macos: 'curl --proto "=https" --tlsv1.2 -sSf https://sh.rustup.rs | sh (or brew install rust)',
    },
  },
  {
    id: 'go',
    name: 'Go',
    shortName: 'GO',
    category: 'systems',
    extension: '.go',
    defaultFilename: 'main.go',
    monacoLanguage: 'go',
    executionMode: 'compiled',
    aliases: ['go', 'golang', 'systems'],
    runtimeLabel: 'go',
    binaries: ['go'],
    defaultTimeoutMs: 15000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

func main() {
	reader := bufio.NewReader(os.Stdin)
	line, _ := reader.ReadString('\\n')
	name := strings.TrimSpace(line)
	if name == "" {
		name = "World"
	}
	fmt.Printf("Hello, %s from Go!\\n", name)
}
`,
    installGuide: {
      windows: 'winget install GoLang.Go or download the Windows MSI installer from https://go.dev/dl/',
      linux: 'sudo apt install -y golang-go (or install official tarball from https://go.dev/dl/).',
      macos: 'brew install go',
    },
  },
  {
    id: 'zig',
    name: 'Zig',
    shortName: 'ZIG',
    category: 'systems',
    extension: '.zig',
    defaultFilename: 'main.zig',
    monacoLanguage: 'c',
    executionMode: 'compiled',
    aliases: ['zig', 'systems'],
    runtimeLabel: 'zig',
    binaries: ['zig'],
    defaultTimeoutMs: 15000,
    supportsFormatting: false,
    sampleInput: '',
    starterCode: `const std = @import("std");

pub fn main() !void {
    const stdout = std.io.getStdOut().writer();
    try stdout.print("Hello from Zig!\\n", .{});
}
`,
    installGuide: {
      windows: 'winget install zig.zig (or download archive from https://ziglang.org/download/).',
      linux: 'Install via snap (sudo snap install zig --classic --beta) or extract tarball from https://ziglang.org/download/.',
      macos: 'brew install zig',
    },
  },
  {
    id: 'python',
    name: 'Python',
    shortName: 'PY',
    category: 'general',
    extension: '.py',
    defaultFilename: 'main.py',
    monacoLanguage: 'python',
    executionMode: 'interpreted',
    aliases: ['python', 'py', 'python3', 'scripting', 'general'],
    runtimeLabel: 'Python 3',
    binaries: ['python3', 'python'],
    defaultTimeoutMs: 8000,
    supportsFormatting: false,
    builtin: true,
    sampleInput: '10\n20\n30\n',
    starterCode: `import sys

lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
if lines:
    nums = [float(x) for x in lines]
    print(f"Count: {len(nums)}, Sum: {sum(nums):g}, Avg: {sum(nums)/len(nums):.2f}")
else:
    print("Hello from Python", sys.version.split()[0])
`,
    installGuide: {
      windows: 'winget install Python.Python.3.12 (ensure "Add Python to PATH" is checked).',
      linux: 'sudo apt install -y python3 (Debian/Ubuntu) or sudo dnf install python3 (Fedora).',
      macos: 'brew install python',
    },
  },
  {
    id: 'java',
    name: 'Java',
    shortName: 'JAVA',
    category: 'general',
    extension: '.java',
    defaultFilename: 'Main.java',
    monacoLanguage: 'java',
    executionMode: 'compiled',
    aliases: ['java', 'jdk', 'javac', 'jvm', 'general'],
    runtimeLabel: 'JDK (javac + java)',
    binaries: ['javac', 'java'],
    defaultTimeoutMs: 15000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        if (scanner.hasNextLine()) {
            String line = scanner.nextLine().trim();
            System.out.println("Hello, " + line + " from Java!");
        } else {
            System.out.println("Hello from Java!");
        }
    }
}
`,
    installGuide: {
      windows: 'winget install EclipseAdoptium.Temurin.21.JDK',
      linux: 'sudo apt install -y default-jdk (or openjdk-21-jdk).',
      macos: 'brew install openjdk@21',
    },
  },
  {
    id: 'csharp',
    name: 'C#',
    shortName: 'C#',
    category: 'general',
    extension: '.cs',
    defaultFilename: 'Program.cs',
    monacoLanguage: 'csharp',
    executionMode: 'compiled',
    aliases: ['csharp', 'c#', 'dotnet', '.net', 'cs', 'general'],
    runtimeLabel: '.NET SDK (dotnet)',
    binaries: ['dotnet'],
    defaultTimeoutMs: 20000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `using System;

class Program {
    static void Main() {
        string? input = Console.ReadLine();
        Console.WriteLine(string.IsNullOrWhiteSpace(input)
            ? "Hello from C#!"
            : $"Hello, {input.Trim()} from C#!");
    }
}
`,
    installGuide: {
      windows: 'winget install Microsoft.DotNet.SDK.8',
      linux: 'sudo apt install -y dotnet-sdk-8.0 (or follow Microsoft package feed instructions).',
      macos: 'brew install --cask dotnet-sdk',
    },
  },
  {
    id: 'php',
    name: 'PHP',
    shortName: 'PHP',
    category: 'general',
    extension: '.php',
    defaultFilename: 'main.php',
    monacoLanguage: 'php',
    executionMode: 'interpreted',
    aliases: ['php', 'php8', 'general'],
    runtimeLabel: 'PHP CLI',
    binaries: ['php'],
    defaultTimeoutMs: 8000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `<?php
$input = trim(stream_get_contents(STDIN));
echo $input !== '' ? "Hello, {$input} from PHP!\\n" : "Hello from PHP " . PHP_VERSION . "\\n";
`,
    installGuide: {
      windows: 'winget install PHP.PHP',
      linux: 'sudo apt install -y php-cli',
      macos: 'brew install php',
    },
  },
  {
    id: 'ruby',
    name: 'Ruby',
    shortName: 'RB',
    category: 'general',
    extension: '.rb',
    defaultFilename: 'main.rb',
    monacoLanguage: 'ruby',
    executionMode: 'interpreted',
    aliases: ['ruby', 'rb', 'general'],
    runtimeLabel: 'Ruby',
    binaries: ['ruby'],
    defaultTimeoutMs: 8000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `input = $stdin.read.strip
if input.empty?
  puts "Hello from Ruby #{RUBY_VERSION}!"
else
  puts "Hello, #{input} from Ruby!"
end
`,
    installGuide: {
      windows: 'winget install RubyInstallerTeam.Ruby.3.3',
      linux: 'sudo apt install -y ruby-full',
      macos: 'brew install ruby',
    },
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    shortName: 'KT',
    category: 'general',
    extension: '.kt',
    defaultFilename: 'Main.kt',
    monacoLanguage: 'kotlin',
    executionMode: 'compiled',
    aliases: ['kotlin', 'kt', 'kotlinc', 'jvm', 'general'],
    runtimeLabel: 'Kotlin Compiler (kotlinc)',
    binaries: ['kotlinc'],
    defaultTimeoutMs: 20000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `fun main() {
    val line = readLine()?.trim()
    println(if (!line.isNullOrEmpty()) "Hello, $line from Kotlin!" else "Hello from Kotlin!")
}
`,
    installGuide: {
      windows: 'Install JDK 17+ and Kotlin CLI via scoop install kotlin or SDKMAN/GitHub releases.',
      linux: 'sdk install kotlin (via SDKMAN) or sudo snap install kotlin --classic.',
      macos: 'brew install kotlin',
    },
  },
  {
    id: 'swift',
    name: 'Swift',
    shortName: 'SWIFT',
    category: 'general',
    extension: '.swift',
    defaultFilename: 'main.swift',
    monacoLanguage: 'swift',
    executionMode: 'interpreted',
    aliases: ['swift', 'general'],
    runtimeLabel: 'Swift',
    binaries: ['swift'],
    defaultTimeoutMs: 15000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `if let line = readLine(), !line.isEmpty {
    print("Hello, \\(line) from Swift!")
} else {
    print("Hello from Swift!")
}
`,
    installGuide: {
      windows: 'Install Swift toolchain from https://www.swift.org/install/windows/',
      linux: 'Install Swift toolchain from https://www.swift.org/install/linux/',
      macos: 'xcode-select --install',
    },
  },
  {
    id: 'dart',
    name: 'Dart',
    shortName: 'DART',
    category: 'general',
    extension: '.dart',
    defaultFilename: 'main.dart',
    monacoLanguage: 'dart',
    executionMode: 'interpreted',
    aliases: ['dart', 'flutter', 'general'],
    runtimeLabel: 'Dart SDK',
    binaries: ['dart'],
    defaultTimeoutMs: 12000,
    supportsFormatting: false,
    sampleInput: 'CodeForge\n',
    starterCode: `import 'dart:io';

void main() {
  final line = stdin.readLineSync()?.trim();
  print(line != null && line.isNotEmpty
      ? 'Hello, $line from Dart!'
      : 'Hello from Dart!');
}
`,
    installGuide: {
      windows: 'choco install dart-sdk or download Dart SDK from https://dart.dev/get-dart',
      linux: 'Install dart package from https://dart.dev/get-dart',
      macos: 'brew tap dart-lang/dart && brew install dart',
    },
  },
];

export const LANGUAGE_MAP: Record<string, LanguageDefinition> = Object.fromEntries(
  LANGUAGES.map((lang) => [lang.id, lang]),
);

export function searchLanguages(query: string, category?: LanguageDefinition['category'] | 'all'): LanguageDefinition[] {
  const q = query.trim().toLowerCase();
  return LANGUAGES.filter((lang) => {
    if (category && category !== 'all' && lang.category !== category) {
      return false;
    }
    if (!q) return true;
    return (
      lang.name.toLowerCase().includes(q) ||
      lang.id.toLowerCase().includes(q) ||
      lang.category.toLowerCase().includes(q) ||
      lang.extension.toLowerCase().includes(q) ||
      lang.aliases.some((alias) => alias.toLowerCase().includes(q))
    );
  });
}
