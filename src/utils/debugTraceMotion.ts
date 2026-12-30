import type { DebugStep } from '../types/ide';

export type DebugEventKind = DebugStep['event'];

export interface DebugEventPalette {
  rgb: string;
  solid: string;
  glow: string;
  dotClass: string;
  textClass: string;
  barBorderClass: string;
  barBgClass: string;
}

const DEBUG_EVENT_PALETTES: Record<DebugEventKind, DebugEventPalette> = {
  line: {
    rgb: '245, 158, 11',
    solid: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.78)',
    dotClass: 'bg-amber-400',
    textClass: 'text-amber-400',
    barBorderClass: 'border-amber-500/30',
    barBgClass: 'bg-amber-500/5',
  },
  call: {
    rgb: '56, 189, 248',
    solid: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.78)',
    dotClass: 'bg-sky-400',
    textClass: 'text-sky-400',
    barBorderClass: 'border-sky-500/35',
    barBgClass: 'bg-sky-500/5',
  },
  return: {
    rgb: '52, 211, 153',
    solid: '#34d399',
    glow: 'rgba(52, 211, 153, 0.76)',
    dotClass: 'bg-emerald-400',
    textClass: 'text-emerald-400',
    barBorderClass: 'border-emerald-500/35',
    barBgClass: 'bg-emerald-500/5',
  },
  exception: {
    rgb: '244, 63, 94',
    solid: '#f43f5e',
    glow: 'rgba(244, 63, 94, 0.85)',
    dotClass: 'bg-rose-400',
    textClass: 'text-rose-400',
    barBorderClass: 'border-rose-500/40',
    barBgClass: 'bg-rose-500/10',
  },
};

export function getDebugEventPalette(event?: DebugEventKind | null): DebugEventPalette {
  if (event && event in DEBUG_EVENT_PALETTES) {
    return DEBUG_EVENT_PALETTES[event];
  }
  return DEBUG_EVENT_PALETTES.line;
}

export function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  const inv = 1 - clamped;
  return 1 - inv * inv * inv;
}

export function computeDebugGlideDuration(
  speedMs: number,
  isPlaying: boolean,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 0;
  if (!isPlaying) return 260;
  const safeSpeed = Number.isFinite(speedMs) && speedMs > 0 ? speedMs : 450;
  return Math.min(280, Math.max(75, Math.round(safeSpeed * 0.62)));
}

export function computeBeamViewportOpacity(
  screenY: number,
  lineHeight: number,
  viewportHeight: number,
): number {
  if (viewportHeight <= 0 || lineHeight <= 0) return 0;
  const lineBottom = screenY + lineHeight;
  if (lineBottom <= -lineHeight * 0.5 || screenY >= viewportHeight + lineHeight * 0.5) {
    return 0;
  }
  if (screenY < 0) {
    return Math.max(0, Math.min(1, 1 + screenY / (lineHeight * 1.15)));
  }
  const overflowBottom = lineBottom - viewportHeight;
  if (overflowBottom > 0) {
    return Math.max(0, Math.min(1, 1 - overflowBottom / (lineHeight * 1.15)));
  }
  return 1;
}

export interface DebugScrollCheckInput {
  lineTop: number;
  lineHeight: number;
  scrollTop: number;
  viewportHeight: number;
  scrollHeight: number;
}

export function computeDebugTargetScrollTop({
  lineTop,
  lineHeight,
  scrollTop,
  viewportHeight,
  scrollHeight,
}: DebugScrollCheckInput): number | null {
  if (viewportHeight <= 0 || lineHeight <= 0) return null;
  const maxScrollTop = Math.max(0, scrollHeight - viewportHeight);
  if (maxScrollTop <= 0) return null;

  const visibleLines = Math.max(1, viewportHeight / lineHeight);
  const comfortMargin = Math.min(viewportHeight * 0.28, Math.max(lineHeight * 1.25, visibleLines * 0.18 * lineHeight));
  const lineBottom = lineTop + lineHeight;

  const isAboveComfortZone = lineTop < scrollTop + comfortMargin;
  const isBelowComfortZone = lineBottom > scrollTop + viewportHeight - comfortMargin;

  if (!isAboveComfortZone && !isBelowComfortZone) {
    return null;
  }

  const desiredTop = lineTop - (viewportHeight - lineHeight) * 0.42;
  const clamped = Math.min(maxScrollTop, Math.max(0, Math.round(desiredTop)));
  return Math.abs(clamped - scrollTop) >= 2 ? clamped : null;
}

export function computeTrailStretch(
  totalDeltaY: number,
  progress: number,
): { offsetY: number; extraHeight: number } {
  const dist = Math.abs(totalDeltaY);
  if (dist < 4 || progress >= 1 || progress <= 0) {
    return { offsetY: 0, extraHeight: 0 };
  }
  // Peak gently around t=0.25 and settle smoothly back to 0 at t=1
  const bell = Math.sin(Math.PI * Math.pow(progress, 0.72));
  const maxStretch = Math.min(20, dist * 0.24);
  const extraHeight = maxStretch * bell;
  // Trailing tail extends behind the leading edge toward the origin line
  const offsetY = totalDeltaY > 0 ? -extraHeight : 0;
  return { offsetY, extraHeight };
}
