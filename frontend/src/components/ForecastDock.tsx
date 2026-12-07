import { useEffect, useMemo, useRef, useState } from 'react';
import { addHours, formatSliderLabel } from '../lib/time';
import { clampHour, nextPlayHour, SLIDER_MAX } from '../lib/sliderLogic';
import type { HourStat } from '../lib/dockHistogram';

interface Props {
  departure: Date | null;
  durationHours: number;
  /** Alias for durationHours (selected route window, in hours). */
  windowHours?: number;
  enabled: boolean;
  loadingFrames: boolean;
  hour: number;
  onHourChange: (h: number) => void;
  onPerf?: (ms: number) => void;
  hourStats?: HourStat[] | null;
}

// Formatters are hoisted to module scope: constructing Intl.DateTimeFormat
// is expensive (~sub-ms each) and this component re-renders on every slider
// hour change, so building them per render added real JS cost to the scrub
// path (review fix, 7 Dec 2026).
const dockFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const weekdayFormatter = new Intl.DateTimeFormat('en-US', { weekday: 'short' });

function dockWhen(d: Date): string {
  return dockFormatter.format(d);
}

function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function weekdayShort(d: Date): string {
  return weekdayFormatter.format(d);
}

export default function ForecastDock(p: Props) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const pending = useRef<number>(p.hour);

  useEffect(() => {
    pending.current = p.hour;
  }, [p.hour]);

  // Play loop: 1000ms per hour at 1x, local state only — never networks.
  // (Playback also halts when frames go away via the !p.enabled guard below.)
  useEffect(() => {
    if (!playing || !p.enabled) return;
    const id = window.setInterval(() => {
      const next = nextPlayHour(pending.current);
      pending.current = next;
      p.onHourChange(next);
    }, 1000 / speed);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, p.enabled]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const v = clampHour(Number(e.target.value));
    pending.current = v;
    setPlaying(false);
    p.onHourChange(v);
  }

  const windowH = p.windowHours ?? p.durationHours ?? 0;
  const bandPct = Math.min(100, Math.max(0, (windowH / SLIDER_MAX) * 100));
  const at = p.departure ? addHours(p.departure, p.hour) : null;
  const ariaText = p.departure ? formatSliderLabel(p.departure, p.hour) : `Hour ${p.hour}`;

  // Day-boundary ticks (local midnights) + labels, plus 6h minor ticks.
  // Memoised on departure only: ticks do not depend on the current hour,
  // so recomputing them on every scrub render was wasted work.
  const departureMs = p.departure?.getTime() ?? null;
  const { dayTicks, minorTicks } = useMemo(() => {
    const days: Array<{ hour: number; label: string; left: number }> = [];
    const minors: number[] = [];
    if (departureMs != null) {
      const departure = new Date(departureMs);
      days.push({ hour: 0, label: weekdayShort(departure), left: 0 });
      for (let h = 1; h <= SLIDER_MAX; h++) {
        const d = addHours(departure, h);
        if (localDayKey(d) !== localDayKey(addHours(departure, h - 1))) {
          days.push({ hour: h, label: weekdayShort(d), left: (h / SLIDER_MAX) * 100 });
        } else if (h % 6 === 0 && h < SLIDER_MAX) {
          minors.push(h);
        }
      }
    }
    return { dayTicks: days, minorTicks: minors };
  }, [departureMs]);

  const stats = p.hourStats ?? null;

  return (
    <div className="dock" role="region" aria-label="Forecast time controls">
      <div className="dock-row">
        <button
          type="button"
          className="dock-play-btn"
          aria-pressed={playing}
          disabled={!p.enabled}
          aria-label={playing ? 'Pause forecast' : 'Play forecast'}
          onClick={() => setPlaying((s) => !s)}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <div role="group" aria-label="Playback speed" className="dock-speed">
          {([1, 2, 4] as const).map((s) => (
            <button
              key={s}
              type="button"
              className="dock-seg-btn"
              aria-pressed={speed === s}
              disabled={!p.enabled}
              onClick={() => setSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
        <output className="dock-readout" aria-live="off" aria-label={ariaText}>
          {at ? (
            <>
              <span className="dock-readout-time">{dockWhen(at)}</span>
              {p.hour > 0 && <span className="dock-offset">+{p.hour} h</span>}
            </>
          ) : (
            'Forecast hours after departure'
          )}
        </output>
        <button
          type="button"
          className="dock-btn"
          disabled={!p.enabled}
          aria-label="Reset to departure"
          onClick={() => {
            pending.current = 0;
            setPlaying(false);
            p.onHourChange(0);
          }}
        >
          Reset
        </button>
      </div>

      <div className="dock-histogram" aria-hidden="true">
        {Array.from({ length: 49 }, (_, h) => {
          const stat = stats?.[h];
          const height = stat ? 2 + Math.min(1, Math.max(0, stat.share)) * 12 : 2;
          return (
            <span
              key={h}
              className={`hist-bar ${stat ? `risk-bg-${Math.min(4, Math.max(0, stat.worst))}` : 'hist-bar-empty'}`}
              style={{ height: `${height}px` }}
            />
          );
        })}
      </div>

      <div className="slider-track-wrap">
        <div className="slider-base" aria-hidden="true" />
        <div className="dock-band" aria-hidden="true" style={{ width: `${bandPct}%` }} />
        <input
          type="range"
          className="fc-slider"
          min={0}
          max={48}
          step={1}
          value={p.hour}
          disabled={!p.enabled}
          aria-label="Forecast hour after departure"
          aria-valuetext={ariaText}
          aria-describedby="dock-caption"
          onChange={handleChange}
          onPointerDown={() => setPlaying(false)}
          onKeyDown={(e) => {
            if (e.key === 'PageUp' || e.key === 'PageDown') {
              e.preventDefault();
              const next = clampHour(p.hour + (e.key === 'PageUp' ? 6 : -6));
              pending.current = next;
              setPlaying(false);
              p.onHourChange(next);
            }
          }}
        />
      </div>

      <div className="dock-ticks" aria-hidden="true">
        {minorTicks.map((h) => (
          <span key={`m-${h}`} className="dock-minor-tick" style={{ left: `${(h / SLIDER_MAX) * 100}%` }} />
        ))}
        {dayTicks.map((t) => (
          <span key={`d-${t.hour}`} className="dock-day-tick" style={{ left: `${t.left}%` }}>
            {t.label}
          </span>
        ))}
      </div>

      <div className="dock-caption-row">
        <span id="dock-caption" className="dock-caption">
          {p.loadingFrames ? 'Loading forecast frames…' : 'Hours after departure'}
        </span>
        <span className="dock-caption-note">Shaded band = selected route travel time</span>
      </div>
    </div>
  );
}
