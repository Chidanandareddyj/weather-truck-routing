import { memo, useState } from 'react';
import type { ScoredRoute } from '../api/types';
import { categoryDef, clampCategory, nearestLevelWord } from '../lib/categories';
import { browserTimeZone, formatDurationHm, formatLocalDateTime, formatLocalTime, parseDate } from '../lib/time';
import { routeLabel } from './panel/useTripRunner';

interface Props {
  route: ScoredRoute;
  isFastest: boolean;
  isSelected: boolean;
  isHover: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onCheckpointHover: (cp: { routeId: string; seq: number } | null) => void;
}

export function ShapeGlyph({ index }: { index: number }) {
  if (index === 4) {
    return (
      <span className="shape-glyph shape-4" aria-hidden="true">
        <span>✕</span>
      </span>
    );
  }
  return <span className={`shape-glyph shape-${index}`} aria-hidden="true" />;
}

export function CategoryChip({ category }: { category: string | number }) {
  const def = categoryDef(category);
  return (
    <span className={`cat-chip cat-chip-${def.index}`}>
      <ShapeGlyph index={def.index} />
      {def.label}
    </span>
  );
}

function fmtMiles(v: number): string {
  return v > 0 && v < 10 ? v.toFixed(1) : String(Math.round(v));
}

/** Short local time without the zone abbreviation (zone is stated once). */
function shortTime(input: string | Date | null | undefined): string {
  const d = parseDate(input);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(d);
}

function cleanSummary(s: string): string {
  return (s || '—').replace(/^via\s+via\s+/i, 'via ');
}

interface StripSeg {
  key: string;
  pct: number;
  cat: number;
}

export function RiskStrip({ route, small = false }: { route: ScoredRoute; small?: boolean }) {
  const rm = route.risk_miles ?? { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0 };
  const total = route.distance_mi || 1;
  const cps = [...(route.checkpoints ?? [])].sort((a, b) => a.mile - b.mile);

  let segs: StripSeg[];
  if (cps.length > 0) {
    // Owned miles: each checkpoint owns the miles since the previous one.
    segs = [];
    let prev = 0;
    cps.forEach((cp, i) => {
      const to = Math.min(total, Math.max(prev, cp.mile));
      const pct = ((to - prev) / total) * 100;
      if (pct > 0) segs.push({ key: `cp-${i}`, pct, cat: clampCategory(cp.category) });
      prev = to;
    });
    if (prev < total) {
      const last = clampCategory(cps[cps.length - 1].category);
      segs.push({ key: 'tail', pct: ((total - prev) / total) * 100, cat: last });
    }
  } else {
    const miles = [rm.low ?? 0, rm.moderate ?? 0, rm.high ?? 0, rm.severe ?? 0, rm.no_travel ?? 0];
    segs = miles
      .map((m, i) => ({ key: `risk-${i}`, pct: Math.max(0, (m / total) * 100), cat: i }))
      .filter((s) => s.pct > 0);
  }

  const ticks: number[] = [];
  for (let m = 100; m < total; m += 100) ticks.push((m / total) * 100);

  const avg = Math.min(4, Math.max(0, route.average_risk ?? 0));
  return (
    <div
      className={`risk-strip${small ? ' risk-strip-small' : ''}`}
      role="img"
      aria-label={`Miles by risk: Low ${Math.round(rm.low ?? 0)}, Moderate ${Math.round(rm.moderate ?? 0)}, High ${Math.round(rm.high ?? 0)}, Severe ${Math.round(rm.severe ?? 0)}, No Travel ${Math.round(rm.no_travel ?? 0)}. Average risk ${avg.toFixed(2)} of 4 (${nearestLevelWord(avg)}).`}
    >
      <div className="risk-strip-bar">
        {segs.map((s) => (
          <span
            key={s.key}
            className={`strip-seg risk-bg-${s.cat}${s.cat === 4 ? ' strip-hatch' : ''}`}
            style={{ width: `${s.pct}%` }}
          />
        ))}
        {ticks.map((left, i) => (
          <span key={i} className="strip-tick" style={{ left: `${left}%` }} aria-hidden="true" />
        ))}
      </div>
    </div>
  );
}

function RouteCardInner(p: Props) {
  const r = p.route;
  const rm = r.risk_miles ?? { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0 };
  const avg = Math.min(4, Math.max(0, r.average_risk ?? 0));
  const isHero = !!r.recommended;
  const [cpOpen, setCpOpen] = useState(false);
  const cps = r.checkpoints ?? [];

  return (
    <article
      className={`route-card${isHero ? ' is-hero' : ''}${p.isSelected ? ' is-selected' : ''}${p.isHover ? ' is-hover' : ''}`}
      data-route-id={r.id}
    >
      <button
        type="button"
        className="route-card-main"
        aria-pressed={p.isSelected}
        onClick={() => p.onSelect(r.id)}
        onMouseEnter={() => p.onHover(r.id)}
        onMouseLeave={() => p.onHover(null)}
        onFocus={() => p.onHover(r.id)}
        onBlur={() => p.onHover(null)}
      >
        <span className="sr-only">
          Select route {routeLabel(r)}, rank {r.rank}
          {r.recommended ? ', recommended' : ''}.{' '}
        </span>
        <span className="route-card-head">
          {isHero && <span className="badge badge-rec">RECOMMENDED</span>}
          <span className="route-name">Route {routeLabel(r)}</span>
          <span className="rank-chip" aria-label={`Rank ${r.rank}`}>
            #{r.rank}
          </span>
          {p.isFastest && <span className="badge badge-fast">Fastest</span>}
          {(rm.no_travel ?? 0) > 0 && (
            <span className="badge badge-notravel">⚑ No Travel {fmtMiles(rm.no_travel)} mi</span>
          )}
        </span>

        {r.reason && <span className="route-reason">{r.reason}</span>}
        <span className="route-summary">{cleanSummary(r.summary)}</span>

        <span className="route-metrics">
          <span>{Math.round(r.distance_mi).toLocaleString('en-US')} mi</span>
          <span aria-hidden="true">·</span>
          <span>{formatDurationHm(r.duration_s)}</span>
          <span aria-hidden="true">·</span>
          <span aria-label={`Arrives ${formatLocalDateTime(r.arrival_eta)}`}>
            Arrives {formatLocalTime(r.arrival_eta)}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Avg risk {avg.toFixed(2)}/4 · {nearestLevelWord(avg)}
          </span>
        </span>

        <RiskStrip route={r} small={!isHero} />

        <span className="risk-stats">
          <span className="risk-stat">
            <span className="risk-stat-value">{fmtMiles(rm.severe ?? 0)} mi</span>
            <span className="risk-stat-label">Severe</span>
          </span>
          <span className="risk-stat">
            <span className="risk-stat-value">{fmtMiles(rm.high ?? 0)} mi</span>
            <span className="risk-stat-label">High</span>
          </span>
          <span className="risk-stat">
            <span className="risk-stat-value">{fmtMiles(rm.no_travel ?? 0)} mi</span>
            <span className="risk-stat-label">No Travel</span>
          </span>
        </span>

        {r.worst && (
          <span className="route-worst">
            Worst: {categoryDef(r.worst.category).label} at mile {Math.round(r.worst.mile)} ·{' '}
            {formatLocalTime(r.worst.eta)}
          </span>
        )}
      </button>

      <div className="cp-accordion">
        <button
          type="button"
          className="cp-toggle"
          aria-expanded={cpOpen}
          onClick={() => setCpOpen((o) => !o)}
        >
          Checkpoints ({cps.length}) <span aria-hidden="true" className="cp-caret">{cpOpen ? '▾' : '▸'}</span>
        </button>
        {cpOpen && (
          <div className="cp-table-wrap">
            <table className="cp-table">
              <caption className="cp-caption">
                Times {browserTimeZone()} · free-flow ETAs
              </caption>
              <thead>
                <tr>
                  <th scope="col">Mile</th>
                  <th scope="col">ETA</th>
                  <th scope="col">Level</th>
                  <th scope="col">Wind mph</th>
                  <th scope="col">Rain in/hr</th>
                  <th scope="col">Snow in/hr</th>
                </tr>
              </thead>
              <tbody>
                {cps.map((cp) => (
                  <tr
                    key={cp.seq}
                    tabIndex={0}
                    onMouseEnter={() => p.onCheckpointHover({ routeId: r.id, seq: cp.seq })}
                    onMouseLeave={() => p.onCheckpointHover(null)}
                    onClick={() => p.onCheckpointHover({ routeId: r.id, seq: cp.seq })}
                    onFocus={() => p.onCheckpointHover({ routeId: r.id, seq: cp.seq })}
                    onBlur={() => p.onCheckpointHover(null)}
                  >
                    <td>{Math.round(cp.mile)}</td>
                    <td>{shortTime(cp.eta)}</td>
                    <td>
                      <CategoryChip category={cp.category} />
                    </td>
                    <td>{cp.wind_mph?.toFixed?.(1) ?? cp.wind_mph}</td>
                    <td>{Number(cp.rain_in_hr ?? 0).toFixed(2)}</td>
                    <td>
                      {Number(cp.snow_in_hr ?? 0).toFixed(2)}
                      {cp.beyond_forecast ? ' *' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cps.some((c) => c.beyond_forecast) && (
              <div className="hint">* Beyond forecast horizon — last available hour used.</div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

const RouteCard = memo(RouteCardInner);
export default RouteCard;
