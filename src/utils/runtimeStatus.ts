import { LANGUAGES } from '../data/languages';
import type { RuntimeAvailability, RuntimeStatus } from '../types/ide';

type RawRuntimeRecord = Record<string, unknown>;

export function isRuntimeActive(rt?: RuntimeStatus | null): boolean {
  if (!rt) return false;
  const normalized = String(rt.status ?? '').trim().toLowerCase();
  return normalized === 'ready' || normalized === 'installed' || normalized === 'active';
}

export function normalizeAvailability(
  rawStatus: unknown,
  resolvedPath: string | null,
): RuntimeAvailability {
  const s = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  if (s === 'ready' || s === 'active') return 'ready';
  if (s === 'installed') return 'installed';
  if (s === 'detection_failed' || s === 'detection-failed' || s === 'failed') {
    return 'detection_failed';
  }
  if (s === 'not_installed' || s === 'not-installed' || s === 'missing') {
    return 'not_installed';
  }
  if (resolvedPath) {
    return 'ready';
  }
  return 'not_installed';
}

function readNullableString(obj: RawRuntimeRecord, camel: string, snake: string): string | null {
  const val = obj[camel] ?? obj[snake];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function normalizeRuntimeStatus(raw: unknown): RuntimeStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as RawRuntimeRecord;
  const languageId = readNullableString(obj, 'languageId', 'language_id');
  if (!languageId) return null;

  const resolvedPath = readNullableString(obj, 'resolvedPath', 'resolved_path');
  const detectedBinary = readNullableString(obj, 'detectedBinary', 'detected_binary');
  const version = readNullableString(obj, 'version', 'version');
  const customPath = readNullableString(obj, 'customPath', 'custom_path');
  const missingDependency = readNullableString(obj, 'missingDependency', 'missing_dependency');
  const errorMessage = readNullableString(obj, 'errorMessage', 'error_message');
  const checkedAt =
    readNullableString(obj, 'checkedAt', 'checked_at') ?? new Date().toISOString();
  const status = normalizeAvailability(obj.status, resolvedPath);

  return {
    languageId,
    status,
    detectedBinary,
    resolvedPath,
    version,
    customPath,
    missingDependency,
    checkedAt,
    errorMessage,
  };
}

export function normalizeRuntimeList(payload: unknown): RuntimeStatus[] {
  const listSource = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { runtimes?: unknown }).runtimes)
      ? (payload as { runtimes: unknown[] }).runtimes
      : null;

  if (!listSource) {
    throw new Error('Malformed runtime detection payload received from backend.');
  }

  const normalizedMap = new Map<string, RuntimeStatus>();
  for (const item of listSource) {
    const rt = normalizeRuntimeStatus(item);
    if (rt) {
      normalizedMap.set(rt.languageId, rt);
    }
  }

  if (normalizedMap.size === 0 && LANGUAGES.length > 0) {
    throw new Error('Runtime detector returned no language statuses.');
  }

  const nowIso = new Date().toISOString();
  return LANGUAGES.map((lang) => {
    const existing = normalizedMap.get(lang.id);
    if (existing) return existing;
    return {
      languageId: lang.id,
      status: 'not_installed',
      detectedBinary: null,
      resolvedPath: null,
      version: null,
      customPath: null,
      missingDependency: `Missing runtime: ${lang.binaries.join(' or ')}`,
      checkedAt: nowIso,
      errorMessage: null,
    };
  });
}
