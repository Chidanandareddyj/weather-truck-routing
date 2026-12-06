import { browserTimeZone } from '../../lib/time';

export type DataSourceTone = 'live' | 'demo' | 'fallback';

interface Props {
  originLabel?: string;
  destinationLabel?: string;
  departure?: Date | null;
  loadLb?: number;
  dataSource?: string;
  dataSourceTone?: DataSourceTone;
}

function code3(label: string | undefined): string {
  const letters = (label ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters.length >= 3 ? letters.slice(0, 3) : letters || '···';
}

/** "Sun 6 Dec 01:00" in the browser zone (24h, matches the dispatch brief). */
function shortWhen(d: Date | null | undefined): string {
  if (!d || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

export default function TopBar(p: Props) {
  const tone = p.dataSourceTone ?? 'live';
  const sourceLabel =
    p.dataSource ?? (tone === 'demo' ? 'Synthetic demo' : tone === 'fallback' ? 'Fallback · MET Norway' : 'Live forecast · Open-Meteo');
  const hasTrip = !!p.originLabel?.trim() || !!p.destinationLabel?.trim();
  const tripChip = hasTrip
    ? [
        `${code3(p.originLabel)} → ${code3(p.destinationLabel)}`,
        shortWhen(p.departure),
        p.loadLb != null && Number.isFinite(p.loadLb) ? `${Math.round(p.loadLb).toLocaleString('en-US')} lb` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <header className="topbar">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false">
          <rect width="18" height="18" rx="3" fill="var(--accent)" />
          <path d="M4 14 C7 10.5, 11 7.5, 14 4" fill="none" stroke="var(--accent-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M10.2 4 L14.2 3.8 L14 7.8" fill="none" stroke="var(--accent-ink)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="4" cy="14" r="1.6" fill="var(--accent-ink)" />
        </svg>
      </span>
      <h1 className="brand-title">
        <span className="brand-title-full">Weather-Aware Truck Routing</span>
        <span className="brand-title-short">WX Truck Routing</span>
      </h1>
      {tripChip && (
        <span className="trip-chip" aria-label={`Trip: ${tripChip}`}>
          {tripChip}
        </span>
      )}
      <span className="topbar-right">
        <span className={`source-pill source-${tone}`} role="status">
          <span className="source-dot" aria-hidden="true" />
          {sourceLabel}
        </span>
        <span className="tz-label">{browserTimeZone()}</span>
      </span>
    </header>
  );
}
