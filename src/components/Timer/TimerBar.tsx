import { memo, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  ChevronDown,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Trophy,
} from 'lucide-react';

const TIMER_STORAGE_KEY = 'codeforge_timer_v1';
const TIMER_STATS_KEY = 'codeforge_timer_stats_v1';
const DEFAULT_SECONDS = 5 * 60; // 05:00 default coding practice timer

interface TimerStats {
  solvedCount: number;
  streak: number;
  totalFocusSeconds: number;
}

const TIMER_PRESETS = [
  { label: '5m', seconds: 5 * 60 },
  { label: '15m', seconds: 15 * 60 },
  { label: '25m', seconds: 25 * 60 },
  { label: '45m', seconds: 45 * 60 },
  { label: '90m', seconds: 90 * 60 },
  { label: 'SW', seconds: 0 },
];

function formatTwoDigits(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

function loadTimerStats(): TimerStats {
  try {
    const raw = localStorage.getItem(TIMER_STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TimerStats>;
      return {
        solvedCount: typeof parsed.solvedCount === 'number' ? Math.max(0, parsed.solvedCount) : 0,
        streak: typeof parsed.streak === 'number' ? Math.max(0, parsed.streak) : 0,
        totalFocusSeconds:
          typeof parsed.totalFocusSeconds === 'number'
            ? Math.max(0, parsed.totalFocusSeconds)
            : 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { solvedCount: 0, streak: 0, totalFocusSeconds: 0 };
}

function playAlertTone(kind: 'milestone' | 'finish'): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    if (kind === 'milestone') {
      osc.frequency.setValueAtTime(523.25, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    } else {
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.46);
    }
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Audio playback optional when blocked by autoplay policy
  }
}

export const TimerBar = memo(function TimerBar() {
  const [configuredSeconds, setConfiguredSeconds] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { configuredSeconds?: number };
        if (
          typeof parsed.configuredSeconds === 'number' &&
          Number.isFinite(parsed.configuredSeconds) &&
          parsed.configuredSeconds >= 0 &&
          parsed.configuredSeconds <= 999 * 60 + 59
        ) {
          return Math.floor(parsed.configuredSeconds);
        }
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_SECONDS;
  });

  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { alertsEnabled?: boolean };
        if (typeof parsed.alertsEnabled === 'boolean') return parsed.alertsEnabled;
      }
    } catch {
      // ignore
    }
    return true;
  });

  const [stats, setStats] = useState<TimerStats>(() => loadTimerStats());
  const [remainingSeconds, setRemainingSeconds] = useState<number>(configuredSeconds);
  const [isRunning, setIsRunning] = useState(false);
  const [isStopwatch, setIsStopwatch] = useState(false);
  const [isFinished, setIsFinished] = useState(false);
  const [alertNotice, setAlertNotice] = useState<'halfway' | 'one-minute' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const [minDraft, setMinDraft] = useState(() =>
    formatTwoDigits(Math.floor(configuredSeconds / 60)),
  );
  const [secDraft, setSecDraft] = useState(() => formatTwoDigits(configuredSeconds % 60));
  const editingFieldRef = useRef<'min' | 'sec' | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const emittedAlertsRef = useRef<{ halfway: boolean; oneMinute: boolean }>({
    halfway: false,
    oneMinute: false,
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        TIMER_STORAGE_KEY,
        JSON.stringify({ configuredSeconds, alertsEnabled }),
      );
    } catch {
      // ignore quota
    }
  }, [configuredSeconds, alertsEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STATS_KEY, JSON.stringify(stats));
    } catch {
      // ignore quota
    }
  }, [stats]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  useEffect(() => {
    const mins = Math.floor(remainingSeconds / 60);
    const secs = remainingSeconds % 60;
    if (editingFieldRef.current !== 'min') {
      setMinDraft(formatTwoDigits(mins));
    }
    if (editingFieldRef.current !== 'sec') {
      setSecDraft(formatTwoDigits(secs));
    }
  }, [remainingSeconds]);

  useEffect(() => {
    if (!isRunning) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (isStopwatch) {
          return prev + 1;
        }
        const next = prev - 1;
        if (next <= 0) {
          setIsRunning(false);
          setIsFinished(true);
          setAlertNotice(null);
          if (alertsEnabled) {
            playAlertTone('finish');
          }
          setStats((s) => ({
            ...s,
            totalFocusSeconds: s.totalFocusSeconds + configuredSeconds,
          }));
          return 0;
        }

        if (configuredSeconds >= 120) {
          const halfway = Math.floor(configuredSeconds / 2);
          if (next === halfway && !emittedAlertsRef.current.halfway) {
            emittedAlertsRef.current.halfway = true;
            setAlertNotice('halfway');
            if (alertsEnabled) playAlertTone('milestone');
          }
          if (next === 60 && !emittedAlertsRef.current.oneMinute) {
            emittedAlertsRef.current.oneMinute = true;
            setAlertNotice('one-minute');
            if (alertsEnabled) playAlertTone('milestone');
          }
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isRunning, isStopwatch, configuredSeconds, alertsEnabled]);

  const applyTimeChange = (nextMinRaw: string, nextSecRaw: string) => {
    const parsedMin = Math.min(999, Math.max(0, Number.parseInt(nextMinRaw || '0', 10) || 0));
    const parsedSec = Math.min(59, Math.max(0, Number.parseInt(nextSecRaw || '0', 10) || 0));
    const total = parsedMin * 60 + parsedSec;
    setConfiguredSeconds(total);
    setRemainingSeconds(total);
    setIsStopwatch(false);
    setIsFinished(false);
    setAlertNotice(null);
    emittedAlertsRef.current = { halfway: false, oneMinute: false };
  };

  const applyPreset = (seconds: number) => {
    setIsRunning(false);
    setIsFinished(false);
    setAlertNotice(null);
    emittedAlertsRef.current = { halfway: false, oneMinute: false };
    setConfiguredSeconds(seconds);
    setRemainingSeconds(seconds);
    setIsStopwatch(seconds === 0);
    setMenuOpen(false);
  };

  const handleMinutesChange = (val: string) => {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 3);
    setMinDraft(digitsOnly);
    applyTimeChange(digitsOnly, secDraft);
  };

  const handleSecondsChange = (val: string) => {
    const digitsOnly = val.replace(/\D/g, '').slice(0, 2);
    setSecDraft(digitsOnly);
    applyTimeChange(minDraft, digitsOnly);
  };

  const handleFieldBlur = () => {
    editingFieldRef.current = null;
    setMinDraft(formatTwoDigits(Math.floor(remainingSeconds / 60)));
    setSecDraft(formatTwoDigits(remainingSeconds % 60));
  };

  const handleStartPause = () => {
    if (isRunning) {
      setIsRunning(false);
      return;
    }

    setIsFinished(false);
    if (remainingSeconds === 0) {
      emittedAlertsRef.current = { halfway: false, oneMinute: false };
      setAlertNotice(null);
      if (configuredSeconds > 0) {
        setRemainingSeconds(configuredSeconds);
        setIsStopwatch(false);
      } else {
        setIsStopwatch(true);
      }
    }
    setIsRunning(true);
  };

  const handleReset = () => {
    setIsRunning(false);
    setIsFinished(false);
    setIsStopwatch(false);
    setAlertNotice(null);
    emittedAlertsRef.current = { halfway: false, oneMinute: false };
    setRemainingSeconds(configuredSeconds);
    setMinDraft(formatTwoDigits(Math.floor(configuredSeconds / 60)));
    setSecDraft(formatTwoDigits(configuredSeconds % 60));
  };

  const handleMarkSolved = () => {
    const elapsedThisRun = isStopwatch
      ? remainingSeconds
      : Math.max(0, configuredSeconds - remainingSeconds);
    setIsRunning(false);
    setStats((s) => ({
      solvedCount: s.solvedCount + 1,
      streak: s.streak + 1,
      totalFocusSeconds: s.totalFocusSeconds + elapsedThisRun,
    }));
    if (alertsEnabled) {
      playAlertTone('milestone');
    }
    setMenuOpen(false);
  };

  const progressPct =
    !isStopwatch && configuredSeconds > 0
      ? Math.max(0, Math.min(100, (remainingSeconds / configuredSeconds) * 100))
      : 0;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <div
        role="group"
        aria-label="Coding session timer"
        className={`relative flex items-center gap-1.5 px-2 py-1 rounded border text-xs transition-colors overflow-hidden shrink-0 ${
          isFinished
            ? 'border-amber-500/70 bg-amber-500/15 text-amber-500'
            : alertNotice === 'one-minute'
              ? 'border-rose-500/60 bg-rose-500/10 text-[var(--cf-text-primary)]'
              : isRunning
                ? 'border-sky-500/50 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]'
                : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 text-[var(--cf-text-primary)]'
        }`}
      >
        <Timer
          className={`w-3.5 h-3.5 shrink-0 ${
            isFinished
              ? 'text-amber-500 animate-pulse'
              : alertNotice === 'one-minute'
                ? 'text-rose-400 animate-pulse'
                : isRunning
                  ? 'text-sky-400'
                  : 'text-[var(--cf-text-muted)]'
          }`}
        />

        {/* Minutes : Seconds Inputs */}
        <div className="flex items-center font-mono tabular-nums text-xs">
          <input
            type="text"
            inputMode="numeric"
            value={minDraft}
            disabled={isRunning}
            onFocus={(e) => {
              editingFieldRef.current = 'min';
              e.target.select();
            }}
            onBlur={handleFieldBlur}
            onChange={(e) => handleMinutesChange(e.target.value)}
            aria-label="Timer minutes"
            title="Minutes"
            className="w-7 text-center bg-transparent rounded px-0.5 py-0.5 focus:outline-none focus:bg-[var(--cf-bg-elevated)] disabled:opacity-90"
          />
          <span className="text-[var(--cf-text-muted)] select-none px-0.5">:</span>
          <input
            type="text"
            inputMode="numeric"
            value={secDraft}
            disabled={isRunning}
            onFocus={(e) => {
              editingFieldRef.current = 'sec';
              e.target.select();
            }}
            onBlur={handleFieldBlur}
            onChange={(e) => handleSecondsChange(e.target.value)}
            aria-label="Timer seconds"
            title="Seconds"
            className="w-6 text-center bg-transparent rounded px-0.5 py-0.5 focus:outline-none focus:bg-[var(--cf-bg-elevated)] disabled:opacity-90"
          />
        </div>

        {isFinished ? (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-500 px-1">
            Done
          </span>
        ) : alertNotice === 'one-minute' ? (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-rose-400 px-1">
            1m left
          </span>
        ) : alertNotice === 'halfway' ? (
          <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-400 px-1">
            50%
          </span>
        ) : null}

        {/* Start / Pause */}
        <button
          type="button"
          onClick={handleStartPause}
          title={isRunning ? 'Pause timer' : 'Start timer'}
          aria-label={isRunning ? 'Pause timer' : 'Start timer'}
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
            isRunning
              ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              : 'bg-sky-600 hover:bg-sky-500 text-white'
          }`}
        >
          {isRunning ? (
            <>
              <Pause className="w-3 h-3" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3 fill-current" />
              <span>Start</span>
            </>
          )}
        </button>

        {/* Reset */}
        <button
          type="button"
          onClick={handleReset}
          title="Reset timer"
          aria-label="Reset timer"
          className="p-1 rounded text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
        </button>

        {/* Presets & Session Stats Trigger */}
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          title="Timer presets & practice stats"
          aria-label="Timer presets and practice stats"
          aria-expanded={menuOpen}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)] transition-colors shrink-0"
        >
          <Trophy className="w-3 h-3 text-amber-400" />
          <span className="tabular-nums">{stats.solvedCount}</span>
          <ChevronDown className="w-3 h-3" />
        </button>

        {/* Subtle bottom progress track */}
        {!isStopwatch && configuredSeconds > 0 && (
          <div
            aria-hidden="true"
            className="absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--cf-border)]/40"
          >
            <div
              style={{ width: `${progressPct}%` }}
              className={`h-full transition-[width] duration-300 ${
                isFinished
                  ? 'bg-amber-400'
                  : alertNotice === 'one-minute'
                    ? 'bg-rose-400'
                    : 'bg-sky-400'
              }`}
            />
          </div>
        )}
      </div>

      {menuOpen && (
        <div
          role="dialog"
          aria-label="Competitive timer presets and stats"
          className="absolute left-0 top-full mt-1.5 w-64 p-3 rounded-md border border-[var(--cf-border)] bg-[var(--cf-bg-panel)] shadow-2xl z-50 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--cf-text-primary)]">
              Practice Timer &amp; Stats
            </span>
            <button
              type="button"
              onClick={() => setAlertsEnabled((v) => !v)}
              title={alertsEnabled ? 'Mute timer alerts' : 'Enable timer alerts'}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--cf-border)] text-[11px] text-[var(--cf-text-muted)] hover:text-[var(--cf-text-primary)]"
            >
              {alertsEnabled ? (
                <>
                  <Bell className="w-3 h-3 text-sky-400" />
                  <span>Alerts On</span>
                </>
              ) : (
                <>
                  <BellOff className="w-3 h-3" />
                  <span>Muted</span>
                </>
              )}
            </button>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-[var(--cf-text-muted)]">Quick Presets</div>
            <div className="grid grid-cols-6 gap-1">
              {TIMER_PRESETS.map((preset) => {
                const isSelected =
                  (preset.seconds === 0 && isStopwatch) ||
                  (!isStopwatch && configuredSeconds === preset.seconds && preset.seconds > 0);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset.seconds)}
                    className={`py-1 rounded border text-[11px] font-mono font-medium transition-colors ${
                      isSelected
                        ? 'border-sky-500 bg-sky-600 text-white'
                        : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)] hover:bg-[var(--cf-bg-elevated)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[var(--cf-border)]">
            <div className="p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-center">
              <div className="text-[10px] text-[var(--cf-text-muted)]">Solved</div>
              <div className="font-mono font-semibold text-sm text-emerald-400 tabular-nums">
                {stats.solvedCount}
              </div>
            </div>
            <div className="p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-center">
              <div className="text-[10px] text-[var(--cf-text-muted)] flex items-center justify-center gap-0.5">
                <Flame className="w-3 h-3 text-amber-400" />
                <span>Streak</span>
              </div>
              <div className="font-mono font-semibold text-sm text-amber-400 tabular-nums">
                {stats.streak}
              </div>
            </div>
            <div className="p-2 rounded border border-[var(--cf-border)] bg-[var(--cf-bg-app)] text-center">
              <div className="text-[10px] text-[var(--cf-text-muted)]">Focus</div>
              <div className="font-mono font-semibold text-sm text-sky-400 tabular-nums">
                {Math.round(stats.totalFocusSeconds / 60)}m
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleMarkSolved}
              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Mark Solved</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setStats({ solvedCount: 0, streak: 0, totalFocusSeconds: 0 })
              }
              className="px-2 py-1.5 rounded border border-[var(--cf-border)] text-[11px] text-[var(--cf-text-muted)] hover:text-rose-400"
            >
              Reset Stats
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
