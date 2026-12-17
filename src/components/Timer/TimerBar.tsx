import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Timer } from 'lucide-react';

const TIMER_STORAGE_KEY = 'codeforge_timer_v1';
const DEFAULT_SECONDS = 5 * 60; // 05:00 default coding practice timer

function formatTwoDigits(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

function playGentleChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.14);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Audio playback optional when blocked by autoplay policy
  }
}

export function TimerBar() {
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

  const [remainingSeconds, setRemainingSeconds] = useState<number>(configuredSeconds);
  const [isRunning, setIsRunning] = useState(false);
  const [isStopwatch, setIsStopwatch] = useState(false);
  const [isFinished, setIsFinished] = useState(false);

  const [minDraft, setMinDraft] = useState(() => formatTwoDigits(Math.floor(configuredSeconds / 60)));
  const [secDraft, setSecDraft] = useState(() => formatTwoDigits(configuredSeconds % 60));
  const editingFieldRef = useRef<'min' | 'sec' | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify({ configuredSeconds }));
    } catch {
      // ignore quota
    }
  }, [configuredSeconds]);

  // Keep draft inputs synced with remaining time unless actively focused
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
        if (prev <= 1) {
          setIsRunning(false);
          setIsFinished(true);
          playGentleChime();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isRunning, isStopwatch]);

  const applyTimeChange = (nextMinRaw: string, nextSecRaw: string) => {
    const parsedMin = Math.min(999, Math.max(0, Number.parseInt(nextMinRaw || '0', 10) || 0));
    const parsedSec = Math.min(59, Math.max(0, Number.parseInt(nextSecRaw || '0', 10) || 0));
    const total = parsedMin * 60 + parsedSec;
    setConfiguredSeconds(total);
    setRemainingSeconds(total);
    setIsStopwatch(false);
    setIsFinished(false);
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
    setRemainingSeconds(configuredSeconds);
    setMinDraft(formatTwoDigits(Math.floor(configuredSeconds / 60)));
    setSecDraft(formatTwoDigits(configuredSeconds % 60));
  };

  const progressPct =
    !isStopwatch && configuredSeconds > 0
      ? Math.max(0, Math.min(100, (remainingSeconds / configuredSeconds) * 100))
      : 0;

  return (
    <div
      role="group"
      aria-label="Coding session timer"
      className={`relative flex items-center gap-1.5 px-2 py-1 rounded border text-xs transition-colors overflow-hidden shrink-0 ${
        isFinished
          ? 'border-amber-500/70 bg-amber-500/15 text-amber-500'
          : isRunning
            ? 'border-sky-500/50 bg-[var(--cf-bg-app)] text-[var(--cf-text-primary)]'
            : 'border-[var(--cf-border)] bg-[var(--cf-bg-app)]/70 text-[var(--cf-text-primary)]'
      }`}
    >
      <Timer
        className={`w-3.5 h-3.5 shrink-0 ${
          isFinished
            ? 'text-amber-500 animate-pulse'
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

      {isFinished && (
        <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-500 px-1">
          Done
        </span>
      )}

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

      {/* Subtle bottom progress track */}
      {!isStopwatch && configuredSeconds > 0 && (
        <div
          aria-hidden="true"
          className="absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--cf-border)]/40"
        >
          <div
            style={{ width: `${progressPct}%` }}
            className={`h-full transition-[width] duration-300 ${
              isFinished ? 'bg-amber-400' : 'bg-sky-400'
            }`}
          />
        </div>
      )}
    </div>
  );
}
