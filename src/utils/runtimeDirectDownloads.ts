export type BrowserOs = 'windows' | 'macos' | 'linux';
export type BrowserArch = 'x64' | 'arm64';

export interface DirectRuntimeDownload {
  languageId: string;
  os: BrowserOs;
  arch: BrowserArch;
  osLabel: string;
  url: string;
  filename: string;
}

export function detectBrowserPlatform(): {
  os: BrowserOs;
  arch: BrowserArch;
  osLabel: string;
} {
  if (typeof navigator === 'undefined') {
    return { os: 'linux', arch: 'x64', osLabel: 'Linux (x64)' };
  }

  const ua = (navigator.userAgent || '').toLowerCase();
  const platform = (navigator.platform || '').toLowerCase();
  const uaDataPlatform = (
    (navigator as unknown as { userAgentData?: { platform?: string } })?.userAgentData?.platform ??
    ''
  ).toLowerCase();

  let os: BrowserOs = 'linux';
  if (uaDataPlatform.includes('win') || platform.includes('win') || ua.includes('windows')) {
    os = 'windows';
  } else if (
    uaDataPlatform.includes('mac') ||
    platform.includes('mac') ||
    ua.includes('macintosh') ||
    ua.includes('mac os x')
  ) {
    os = 'macos';
  }

  let arch: BrowserArch = 'x64';
  if (
    ua.includes('arm64') ||
    ua.includes('aarch64') ||
    platform.includes('arm') ||
    (os === 'macos' && ua.includes('apple'))
  ) {
    arch = 'arm64';
  }

  const osLabel =
    os === 'windows'
      ? `Windows (${arch === 'arm64' ? 'ARM64' : 'x64'})`
      : os === 'macos'
        ? `macOS (${arch === 'arm64' ? 'Apple Silicon' : 'Intel'})`
        : `Linux (${arch === 'arm64' ? 'ARM64' : 'x64'})`;

  return { os, arch, osLabel };
}

async function resolveLatestKotlinZipUrl(): Promise<{ url: string; filename: string }> {
  const fallbackVersion = '2.1.10';
  const fallback = {
    url: `https://github.com/JetBrains/kotlin/releases/download/v${fallbackVersion}/kotlin-compiler-${fallbackVersion}.zip`,
    filename: `kotlin-compiler-${fallbackVersion}.zip`,
  };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://api.github.com/repos/JetBrains/kotlin/releases/latest', {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const asset = json.assets?.find(
      (a) => a.name.startsWith('kotlin-compiler-') && a.name.endsWith('.zip'),
    );
    if (asset?.browser_download_url) {
      return { url: asset.browser_download_url, filename: asset.name };
    }
  } catch {
    // use verified fallback asset URL
  }
  return fallback;
}

export async function resolveDirectRuntimeDownload(
  languageId: string,
): Promise<DirectRuntimeDownload> {
  const { os, arch, osLabel } = detectBrowserPlatform();

  switch (languageId) {
    case 'rust':
      if (os === 'windows') {
        const rustTarget =
          arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://static.rust-lang.org/rustup/dist/${rustTarget}/rustup-init.exe`,
          filename: 'rustup-init.exe',
        };
      }
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: 'https://static.rust-lang.org/rustup/rustup-init.sh',
        filename: 'rustup-init.sh',
      };

    case 'go': {
      const goVersion = '1.23.6';
      if (os === 'windows') {
        const goArch = arch === 'arm64' ? 'arm64' : 'amd64';
        const filename = `go${goVersion}.windows-${goArch}.msi`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://go.dev/dl/${filename}`,
          filename,
        };
      }
      if (os === 'macos') {
        const goArch = arch === 'arm64' ? 'arm64' : 'amd64';
        const filename = `go${goVersion}.darwin-${goArch}.pkg`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://go.dev/dl/${filename}`,
          filename,
        };
      }
      const goArch = arch === 'arm64' ? 'arm64' : 'amd64';
      const filename = `go${goVersion}.linux-${goArch}.tar.gz`;
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: `https://go.dev/dl/${filename}`,
        filename,
      };
    }

    case 'zig': {
      const zigVersion = '0.14.0';
      const zigArch = arch === 'arm64' ? 'aarch64' : 'x86_64';
      if (os === 'windows') {
        const filename = `zig-windows-${zigArch}-${zigVersion}.zip`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://ziglang.org/download/${zigVersion}/${filename}`,
          filename,
        };
      }
      const zigOs = os === 'macos' ? 'macos' : 'linux';
      const filename = `zig-${zigOs}-${zigArch}-${zigVersion}.tar.xz`;
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: `https://ziglang.org/download/${zigVersion}/${filename}`,
        filename,
      };
    }

    case 'java': {
      const adoptiumOs = os === 'macos' ? 'mac' : os;
      const adoptiumArch = arch === 'arm64' ? 'aarch64' : 'x64';
      const ext = os === 'windows' ? 'msi' : os === 'macos' ? 'pkg' : 'tar.gz';
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: `https://api.adoptium.net/v3/binary/latest/21/ga/${adoptiumOs}/${adoptiumArch}/jdk/hotspot/normal/eclipse`,
        filename: `OpenJDK21-${adoptiumOs}-${adoptiumArch}.${ext}`,
      };
    }

    case 'csharp':
      if (os === 'windows') {
        const dnArch = arch === 'arm64' ? 'arm64' : 'x64';
        const filename = `dotnet-sdk-win-${dnArch}.exe`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://aka.ms/dotnet/8.0/${filename}`,
          filename,
        };
      }
      if (os === 'macos') {
        const dnArch = arch === 'arm64' ? 'arm64' : 'x64';
        const filename = `dotnet-sdk-osx-${dnArch}.pkg`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://aka.ms/dotnet/8.0/${filename}`,
          filename,
        };
      }
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: 'https://dot.net/v1/dotnet-install.sh',
        filename: 'dotnet-install.sh',
      };

    case 'php':
      if (os === 'windows') {
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: 'https://windows.php.net/downloads/releases/latest/php-8.3-nts-Win32-vs16-x64-latest.zip',
          filename: 'php-8.3-win-x64.zip',
        };
      }
      if (os === 'linux') {
        const phpArch = arch === 'arm64' ? 'aarch64' : 'x86_64';
        const filename = `php-8.3.14-cli-linux-${phpArch}.tar.gz`;
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://dl.static-php.dev/static-php-cli/bulk/${filename}`,
          filename,
        };
      }
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: 'https://www.php.net/distributions/php-8.3.14.tar.gz',
        filename: 'php-8.3.14.tar.gz',
      };

    case 'ruby':
      if (os === 'windows') {
        const filename = 'rubyinstaller-devkit-3.3.6-1-x64.exe';
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: `https://github.com/oneclick/rubyinstaller2/releases/download/RubyInstaller-3.3.6-1/${filename}`,
          filename,
        };
      }
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: 'https://cache.ruby-lang.org/pub/ruby/3.3/ruby-3.3.6.tar.gz',
        filename: 'ruby-3.3.6.tar.gz',
      };

    case 'kotlin': {
      const latest = await resolveLatestKotlinZipUrl();
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: latest.url,
        filename: latest.filename,
      };
    }

    case 'swift':
      if (os === 'windows') {
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: 'https://download.swift.org/swift-6.0.3-release/windows10/swift-6.0.3-RELEASE/swift-6.0.3-RELEASE-windows10.exe',
          filename: 'swift-6.0.3-RELEASE-windows10.exe',
        };
      }
      if (os === 'macos') {
        return {
          languageId,
          os,
          arch,
          osLabel,
          url: 'https://download.swift.org/swiftly/darwin/swiftly.pkg',
          filename: 'swiftly.pkg',
        };
      }
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: `https://download.swift.org/swiftly/linux/swiftly-${arch === 'arm64' ? 'aarch64' : 'x86_64'}.tar.gz`,
        filename: `swiftly-${arch === 'arm64' ? 'aarch64' : 'x86_64'}.tar.gz`,
      };

    case 'dart': {
      const dartOs = os === 'windows' ? 'windows' : os === 'macos' ? 'macos' : 'linux';
      const dartArch = arch === 'arm64' ? 'arm64' : 'x64';
      const filename = `dartsdk-${dartOs}-${dartArch}-release.zip`;
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: `https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/${filename}`,
        filename,
      };
    }

    default:
      return {
        languageId,
        os,
        arch,
        osLabel,
        url: '/api/download/package/source',
        filename: 'CodeForge-source.tar.gz',
      };
  }
}

export function triggerBrowserDirectDownload(url: string, filename: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
