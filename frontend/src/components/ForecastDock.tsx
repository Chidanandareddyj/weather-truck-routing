import { useEffect, useRef, useState } from 'react';
import { formatLocalDateTime, formatSliderLabel } from '../lib/time';
import { clampHour, nextPlayHour, SLIDER_MAX } from '../lib/sliderLogic';

interface Props {
  departure: Date | null;
  durationHours: number;
  enabled: boolean;
  loadingFrames: boolean;
  hour: number;
  onHourChange: (h: number) => void;
  onPerf: (ms: number) => void;
}

export default function ForecastDock(p: Props) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [labelHour, setLabelHour] = useState(p.hour);
  const raf = useRef<number | null>(null);
  const pending = useRef<number>(p.hour);
  const labelRef = useRef<HTMLOutputElement | null>(null);
  const progRef = useRef<number | null>(null);

  // Sync label from the parent-controlled hour (Play / Reset / map) using the
  // React-endorsed "adjust state during render" pattern.
  const [prevHour, setPrevHour] = useState(p.hour);
  if (p.hour !== prevHour) {
    setPrevHour(p.hour);
    setLabelHour(p.hour);
  }
  useEffect(() => { pending.current = p.hour; }, [p.hour]);

  useEffect(() => {
    labelRef.current?.setAttribute(
      'aria-label',
      p.departure ? formatSliderLabel(p.departure, labelHour) : '',
    );
  }, [labelHour, p.departure]);

  // Play loop
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const next = nextPlayHour(pending.current);
      pending.current = next;
      p.onHourChange(next);
    }, 350 / speed);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const v = clampHour(Number(e.target.value));
    pending.current = v;
    setPlaying(false);
    if (raf.current == null) {
      raf.current = requestAnimationFrame(() => {
        raf.current = null;
        p.onHourChange(pending.current);
        setLabelHour(pending.current);
        // NOTE: no perf sample here — time-to-rAF measures frame scheduling,
        // not paint. MapView times the setPaintProperty call itself and
        // reports via onPerf; mixing both polluted the ?perf=1 readout.
      });
    }
    if (progRef.current) clearTimeout(progRef.current);
    progRef.current = setTimeout(() => { progRef.current = null; }, 150);
  }

  const bandPct = Math.min(100, Math.max(0, (p.durationHours / SLIDER_MAX) * 100));
  const ariaText = p.departure ? formatSliderLabel(p.departure, labelHour) : `Hour ${labelHour}`;

  return (
    <div className="dock" role="region" aria-label="Forecast time controls">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="dock-btn"
          aria-pressed={playing}
          disabled={!p.enabled}
          aria-label={playing ? 'Pause forecast playback' : 'Play forecast'}
          onClick={() => setPlaying((s) => !s)}
        >
          {playing ? '⏸ Pause' : '▶ Play'}
        </button>
        <div role="group" aria-label="Playback speed" style={{ display: 'flex', gap: 4 }}>
          {([1, 2, 4] as const).map((s) => (
            <button
              key={s}
              type="button"
              className="dock-btn"
              aria-pressed={speed === s}
              disabled={!p.enabled}
              onClick={() => setSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
        <output
          ref={labelRef}
          aria-live="off"
          style={{ fontWeight: 700, fontSize: 14, flex: '1 1 200px', minWidth: 0 }}
          aria-label={ariaText}
        >
          {p.departure ? formatSliderLabel(p.departure, labelHour) : 'Forecast hours after departure'}
        </output>
        <button
          type="button"
          className="dock-btn"
          disabled={!p.enabled}
          onClick={() => { pending.current = 0; p.onHourChange(0); setLabelHour(0); }}
        >
          Reset to departure
        </button>
      </div>

      <div className="slider-track-wrap" style={{ ['--band-pct' as string]: `${bandPct}%` }}>
        <div className="slider-band" aria-hidden="true" />
        <input
          type="range"
          className="fc-slider"
          min={0}
          max={48}
          step={1}
          value={labelHour}
          disabled={!p.enabled}
          aria-label="Forecast hour after departure"
          aria-valuetext={ariaText}
          aria-describedby="dock-caption"
          onChange={handleChange}
          onPointerDown={() => setPlaying(false)}
          onKeyDown={(e) => {
            // Native range handles arrows/Home/End; PageUp/PageDown handled by browser step x? keep explicit for +-6
            if (e.key === 'PageUp' || e.key === 'PageDown') {
              e.preventDefault();
              const next = clampHour(labelHour + (e.key === 'PageUp' ? 6 : -6));
              pending.current = next;
              p.onHourChange(next);
              setLabelHour(next);
            }
          }}
        />
      </div>
      <div className="slider-ticks" aria-hidden="true">
        {[0, 6, 12, 18, 24, 30, 36, 42, 48].map((h) => (
          <span key={h}>{tickLabel(p.departure, h)}</span>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span id="dock-caption" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Hours after departure{p.departure ? ` · ${formatLocalDateTime(addHoursSafe(p.departure, labelHour))}` : ''}
          {p.loadingFrames ? ' · Loading forecast frames…' : ''}
        </span>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Shaded band = selected route travel time</span>
      </div>
      {p.loadingFrames && (
        <div className="indeterminate" role="progressbar" aria-label="Loading forecast frames" style={{ marginTop: 6 }} />
      )}
    </div>
  );
}

function addHoursSafe(d: Date, h: number): Date {
  return new Date(d.getTime() + h * 3600_000);
}

/** Tick label: weekday at day boundaries (0/24/48h), else "+Nh". */
function tickLabel(departure: Date | null, h: number): string {
  if (departure && h % 24 === 0) {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(addHoursSafe(departure, h));
  }
  return `${h}h`;
}
