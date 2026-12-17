import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { AppUpdateCheckResult } from '../src/types/ide.ts';

const MAX_MANIFEST_BYTES = 128 * 1024;

export function getCurrentAppVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (parsed.version && typeof parsed.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim().replace(/^v/i, '');
      }
    }
  } catch {
    // ignore read failure
  }
  return '1.0.0';
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('+')[0];
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? '',
  };
}

/**
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return a.localeCompare(b);
  }
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (!pa.prerelease) return 1; // stable > prerelease
  if (!pb.prerelease) return -1;
  return pa.prerelease.localeCompare(pb.prerelease);
}

function isDisallowedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isDisallowedIp(normalized.slice(7));
  }

  const family = net.isIP(normalized);
  if (family === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }

  if (family === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(normalized)) return true; // link-local fe80::/10
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

export async function validateSafeHttpsUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Update URL must use https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Update URL must not contain credentials');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Update URL host is not allowed');
  }

  if (net.isIP(host)) {
    if (isDisallowedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed for update feeds');
    }
    return parsed;
  }

  const resolved = await dns.lookup(host, { all: true });
  if (!resolved || resolved.length === 0) {
    throw new Error('Unable to resolve update feed hostname');
  }
  for (const addr of resolved) {
    if (isDisallowedIp(addr.address)) {
      throw new Error('Update feed resolved to a restricted network address');
    }
  }
  return parsed;
}

function sanitizePublicLink(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

export interface ParsedReleaseManifest {
  version: string;
  releaseNotes: string | null;
  downloadUrl: string | null;
  publishedAt: string | null;
}

export function parseUpdateManifest(payload: unknown): ParsedReleaseManifest {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid update manifest format');
  }
  const obj = payload as Record<string, unknown>;
  const rawVersion =
    typeof obj.version === 'string'
      ? obj.version
      : typeof obj.tag_name === 'string'
        ? obj.tag_name
        : typeof obj.name === 'string'
          ? obj.name
          : '';
  const cleanedVersion = rawVersion.trim().replace(/^v/i, '');
  if (!parseSemver(cleanedVersion)) {
    throw new Error('Update manifest does not contain a valid semantic version');
  }

  const rawNotes =
    typeof obj.releaseNotes === 'string'
      ? obj.releaseNotes
      : typeof obj.notes === 'string'
        ? obj.notes
        : typeof obj.body === 'string'
          ? obj.body
          : null;

  const downloadUrl =
    sanitizePublicLink(obj.downloadUrl) ??
    sanitizePublicLink(obj.html_url) ??
    sanitizePublicLink(obj.url);

  const publishedAt =
    typeof obj.publishedAt === 'string'
      ? obj.publishedAt
      : typeof obj.published_at === 'string'
        ? obj.published_at
        : null;

  return {
    version: cleanedVersion,
    releaseNotes: rawNotes ? rawNotes.slice(0, 2000) : null,
    downloadUrl,
    publishedAt,
  };
}

function readLocalBundledManifest(): ParsedReleaseManifest {
  const pkgVersion = getCurrentAppVersion();
  const versionPath = path.resolve(process.cwd(), 'public', 'version.json');
  if (fs.existsSync(versionPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
      const parsed = parseUpdateManifest(data);
      if (compareSemver(pkgVersion, parsed.version) > 0) {
        return {
          ...parsed,
          version: pkgVersion,
        };
      }
      return parsed;
    } catch {
      // fall through to package version
    }
  }
  return {
    version: pkgVersion,
    releaseNotes: null,
    downloadUrl: null,
    publishedAt: null,
  };
}

function resolveUpdateFeedCandidates(rawInput: string): {
  urls: string[];
  fallbackRepoUrl: string | null;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) return { urls: [], fallbackRepoUrl: null };

  // Shorthand `owner/repo`
  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  // Full GitHub repo URL `https://github.com/owner/repo`
  const ghUrlMatch = trimmed.match(
    /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/)?$/i,
  );
  const ghPair = shortMatch ?? ghUrlMatch;
  if (ghPair) {
    const owner = ghPair[1];
    const repo = ghPair[2].replace(/\.git$/i, '');
    return {
      urls: [
        `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
        `https://raw.githubusercontent.com/${owner}/${repo}/main/public/version.json`,
        `https://raw.githubusercontent.com/${owner}/${repo}/main/package.json`,
      ],
      fallbackRepoUrl: `https://github.com/${owner}/${repo}`,
    };
  }

  return { urls: [trimmed], fallbackRepoUrl: null };
}

function readPackageRepositoryUrl(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    if (!fs.existsSync(pkgPath)) return '';
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      repository?: string | { url?: string };
    };
    const raw =
      typeof pkg.repository === 'string'
        ? pkg.repository
        : typeof pkg.repository?.url === 'string'
          ? pkg.repository.url
          : '';
    return raw.replace(/^git\+/, '').trim();
  } catch {
    return '';
  }
}

async function fetchManifestFromUrl(
  rawUrl: string,
  currentVersion: string,
): Promise<{ parsed: ParsedReleaseManifest; sourceHost: string }> {
  const safeUrl = await validateSafeHttpsUrl(rawUrl);
  const res = await fetch(safeUrl, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      'User-Agent': `CodeForge/${currentVersion}`,
    },
  });

  if (!res.ok) {
    throw new Error(`Update server responded with status ${res.status}`);
  }

  const contentLength = Number(res.headers.get('content-length') ?? 0);
  if (contentLength > MAX_MANIFEST_BYTES) {
    throw new Error('Update manifest exceeds allowed size');
  }

  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
    throw new Error('Update manifest exceeds allowed size');
  }

  return {
    parsed: parseUpdateManifest(JSON.parse(text)),
    sourceHost: safeUrl.hostname,
  };
}

export async function checkForAppUpdates(options?: {
  feedUrl?: string;
  currentVersionOverride?: string;
}): Promise<AppUpdateCheckResult> {
  const currentVersion = (options?.currentVersionOverride || getCurrentAppVersion()).replace(/^v/i, '');
  const checkedAt = new Date().toISOString();

  const configuredFeed =
    (options?.feedUrl ?? '').trim() ||
    (process.env.CODEFORGE_UPDATE_URL ?? '').trim() ||
    readPackageRepositoryUrl();

  const appUrlRaw = (process.env.APP_URL ?? '').trim();
  const appUrlValid =
    appUrlRaw &&
    appUrlRaw !== 'MY_APP_URL' &&
    appUrlRaw.startsWith('https://');

  const candidateInput =
    configuredFeed || (appUrlValid ? `${appUrlRaw.replace(/\/+$/, '')}/version.json` : '');
  const isExplicitFeed = Boolean(configuredFeed);

  const localManifest = readLocalBundledManifest();
  if (!isExplicitFeed && compareSemver(localManifest.version, currentVersion) > 0) {
    return {
      status: 'update_available',
      currentVersion,
      latestVersion: localManifest.version,
      message: `New version available: v${localManifest.version}`,
      releaseNotes: localManifest.releaseNotes,
      downloadUrl: localManifest.downloadUrl,
      publishedAt: localManifest.publishedAt,
      source: 'local-manifest',
      checkedAt,
    };
  }

  if (!candidateInput) {
    const cmp = compareSemver(localManifest.version, currentVersion);
    if (cmp > 0) {
      return {
        status: 'update_available',
        currentVersion,
        latestVersion: localManifest.version,
        message: `New version available: v${localManifest.version}`,
        releaseNotes: localManifest.releaseNotes,
        downloadUrl: localManifest.downloadUrl,
        publishedAt: localManifest.publishedAt,
        source: 'local-manifest',
        checkedAt,
      };
    }
    return {
      status: 'up_to_date',
      currentVersion,
      latestVersion: localManifest.version,
      message: `You are using the latest version (v${currentVersion}).`,
      releaseNotes: localManifest.releaseNotes,
      downloadUrl: null,
      publishedAt: localManifest.publishedAt,
      source: 'local-manifest',
      checkedAt,
    };
  }

  const { urls, fallbackRepoUrl } = resolveUpdateFeedCandidates(candidateInput);

  try {
    let lastError: unknown = null;
    for (const url of urls) {
      try {
        const { parsed, sourceHost } = await fetchManifestFromUrl(url, currentVersion);
        const cmp = compareSemver(parsed.version, currentVersion);
        const effectiveDownloadUrl = parsed.downloadUrl ?? fallbackRepoUrl;

        if (cmp > 0) {
          return {
            status: 'update_available',
            currentVersion,
            latestVersion: parsed.version,
            message: `New version available: v${parsed.version}`,
            releaseNotes: parsed.releaseNotes,
            downloadUrl: effectiveDownloadUrl,
            publishedAt: parsed.publishedAt,
            source: fallbackRepoUrl ? 'github' : sourceHost,
            checkedAt,
          };
        }

        return {
          status: 'up_to_date',
          currentVersion,
          latestVersion: parsed.version,
          message: `You are using the latest version (v${currentVersion}).`,
          releaseNotes: parsed.releaseNotes,
          downloadUrl: effectiveDownloadUrl,
          publishedAt: parsed.publishedAt,
          source: fallbackRepoUrl ? 'github' : sourceHost,
          checkedAt,
        };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError ?? new Error('Unable to fetch update manifest');
  } catch (err) {
    if (!isExplicitFeed) {
      const localManifest = readLocalBundledManifest();
      const cmp = compareSemver(localManifest.version, currentVersion);
      if (cmp > 0) {
        return {
          status: 'update_available',
          currentVersion,
          latestVersion: localManifest.version,
          message: `New version available: v${localManifest.version}`,
          releaseNotes: localManifest.releaseNotes,
          downloadUrl: localManifest.downloadUrl,
          publishedAt: localManifest.publishedAt,
          source: 'local-manifest',
          checkedAt,
        };
      }
      return {
        status: 'up_to_date',
        currentVersion,
        latestVersion: localManifest.version,
        message: `You are using the latest version (v${currentVersion}).`,
        releaseNotes: localManifest.releaseNotes,
        downloadUrl: null,
        publishedAt: localManifest.publishedAt,
        source: 'local-manifest',
        checkedAt,
      };
    }
    return {
      status: 'error',
      currentVersion,
      latestVersion: null,
      message:
        err instanceof Error
          ? `Could not check for updates: ${err.message}`
          : 'Could not check for updates.',
      releaseNotes: null,
      downloadUrl: null,
      publishedAt: null,
      source: 'remote',
      checkedAt,
    };
  }
}
