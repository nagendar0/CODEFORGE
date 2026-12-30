import { describe, expect, it } from 'vitest';
import {
  computeBeamViewportOpacity,
  computeDebugGlideDuration,
  computeDebugTargetScrollTop,
  computeTrailStretch,
  easeOutCubic,
  getDebugEventPalette,
} from '../src/utils/debugTraceMotion';

describe('debugTraceMotion', () => {
  it('returns distinct event palettes and falls back to line palette', () => {
    const line = getDebugEventPalette('line');
    const call = getDebugEventPalette('call');
    const ret = getDebugEventPalette('return');
    const exc = getDebugEventPalette('exception');
    expect(line.solid).toBe('#f59e0b');
    expect(call.solid).not.toBe(line.solid);
    expect(ret.solid).not.toBe(call.solid);
    expect(exc.solid).not.toBe(ret.solid);
    expect(getDebugEventPalette(undefined).solid).toBe(line.solid);
  });

  it('clamps easeOutCubic cleanly between 0 and 1', () => {
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 4);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
  });

  it('adapts glide duration for manual stepping, playback speed, and reduced motion', () => {
    expect(computeDebugGlideDuration(450, true, true)).toBe(0);
    expect(computeDebugGlideDuration(900, false, false)).toBe(260);
    expect(computeDebugGlideDuration(85, true, false)).toBe(75);
    expect(computeDebugGlideDuration(450, true, false)).toBe(279);
    expect(computeDebugGlideDuration(900, true, false)).toBe(280);
  });

  it('fades beam opacity smoothly near viewport boundaries', () => {
    expect(computeBeamViewportOpacity(120, 20, 400)).toBe(1);
    expect(computeBeamViewportOpacity(-100, 20, 400)).toBe(0);
    expect(computeBeamViewportOpacity(450, 20, 400)).toBe(0);

    const partialTop = computeBeamViewportOpacity(-10, 20, 400);
    expect(partialTop).toBeGreaterThan(0);
    expect(partialTop).toBeLessThan(1);

    const partialBottom = computeBeamViewportOpacity(390, 20, 400);
    expect(partialBottom).toBeGreaterThan(0);
    expect(partialBottom).toBeLessThan(1);
  });

  it('computes synchronized comfort-margin scroll targets without unnecessary jumps', () => {
    // Fits in single viewport -> never scroll
    expect(
      computeDebugTargetScrollTop({
        lineTop: 200,
        lineHeight: 20,
        scrollTop: 0,
        viewportHeight: 400,
        scrollHeight: 380,
      }),
    ).toBeNull();

    // Comfortably inside viewport -> stay put
    expect(
      computeDebugTargetScrollTop({
        lineTop: 180,
        lineHeight: 20,
        scrollTop: 0,
        viewportHeight: 400,
        scrollHeight: 1600,
      }),
    ).toBeNull();

    // Approaching bottom edge -> scroll ahead smoothly
    const scrollDown = computeDebugTargetScrollTop({
      lineTop: 360,
      lineHeight: 20,
      scrollTop: 0,
      viewportHeight: 400,
      scrollHeight: 1600,
    });
    expect(scrollDown).not.toBeNull();
    expect(scrollDown!).toBeGreaterThan(100);
    expect(scrollDown!).toBeLessThan(1200);

    // Approaching top edge -> scroll up smoothly and clamp >= 0
    const scrollUp = computeDebugTargetScrollTop({
      lineTop: 420,
      lineHeight: 20,
      scrollTop: 400,
      viewportHeight: 400,
      scrollHeight: 1600,
    });
    expect(scrollUp).not.toBeNull();
    expect(scrollUp!).toBeLessThan(400);
  });

  it('stretches the beam behind its leading edge during jumps and settles to zero', () => {
    expect(computeTrailStretch(100, 0)).toEqual({ offsetY: 0, extraHeight: 0 });
    expect(computeTrailStretch(100, 1)).toEqual({ offsetY: 0, extraHeight: 0 });

    const downward = computeTrailStretch(120, 0.3);
    expect(downward.extraHeight).toBeGreaterThan(0);
    expect(downward.extraHeight).toBeLessThanOrEqual(20);
    expect(downward.offsetY).toBeCloseTo(-downward.extraHeight, 5);

    const upward = computeTrailStretch(-120, 0.3);
    expect(upward.extraHeight).toBeGreaterThan(0);
    expect(upward.offsetY).toBe(0);
  });
});
