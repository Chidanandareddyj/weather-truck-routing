import { memo } from 'react';
import type { ScoredRoute } from '../api/types';
import { CATEGORIES, categoryDef, nearestLevelWord } from '../lib/categories';
import { formatDurationHm, formatLocalDateTime, formatLocalTime } from '../lib/time';

interface Props {
  route: ScoredRoute;
  isFastest: boolean;
  isSelected: boolean;
  isHover: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onCheckpointHover: (cp: { routeId: string; seq: number } | null) => void;
}

function ShapeGlyph({ index, size = 12 }: { index: number; size?: number }) {
  const s = size;
  if (index === 1) return <span aria-hidden="true" style={{ display: 'inline-block', width: s, height: s, background: 'currentColor' }} />;
  if (index === 2)
    return (
      <span aria-hidden="true" style={{ display: 'inline-block', width: s, height: s, background: 'currentColor', transform: 'rotate(45deg)' }} />
    );
  if (index === 3)
    return (
      <span aria-hidden="true" style={{ display: 'inline-block', width: 0, height: 0, borderLeft: `${s / 2}px solid transparent`, borderRight: `${s / 2}px solid transparent`, borderBottom: `${s}px solid currentColor`, verticalAlign: 'middle' }} />
    );
  if (index === 4)
    return <span aria-hidden="true" style={{ fontWeight: 900, lineHeight: 1 }}>⬢✕</span>;
  return (
    <span aria-hidden="true" style={{ display: 'inline-block', width: s, height: s, borderRadius: '50%', background: 'currentColor' }} />
  );
}

export function CategoryChip({ category }: { category: string | number }) {
  const def = categoryDef(category);
  return (
    <span
      className="cat-chip"
      style={{ background: def.color, color: def.chipText }}
    >
      <ShapeGlyph index={def.index} />
      {def.label}
    </span>
  );
}

/** Miles with a tenth when small, so a >0 value never displays as "0 mi". */
function fmtMiles(v: number): string {
  return v > 0 && v < 10 ? v.toFixed(1) : String(Math.round(v));
}

function RouteCardInner(p: Props) {
  const r = p.route;
  const rm = r.risk_miles ?? { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0 };
  const total = r.distance_mi || 1;
  const avg = Math.min(4, Math.max(0, r.average_risk ?? 0));
  const segs = [
    { key: 'low', miles: rm.low ?? 0 },
    { key: 'moderate', miles: rm.moderate ?? 0 },
    { key: 'high', miles: rm.high ?? 0 },
    { key: 'severe', miles: rm.severe ?? 0 },
    { key: 'no_travel', miles: rm.no_travel ?? 0 },
  ];

  return (
    <article
      className={`route-card${p.isSelected ? ' is-selected' : ''}${p.isHover ? ' is-hover' : ''}`}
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
        <span className="sr-only">Select route {r.rank}{r.recommended ? ', recommended' : ''}. </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <strong style={{ fontSize: 16 }}>Route {r.rank}</strong>
          {r.recommended && (
            <span className="badge badge-rec">★ Recommended</span>
          )}
          {p.isFastest && <span className="badge badge-fast">Fastest</span>}
          {(rm.no_travel ?? 0) > 0 && (
            <span className="badge badge-notravel">⚑ No Travel {fmtMiles(rm.no_travel)} mi</span>
          )}
        </div>
        <div className="hint" style={{ marginTop: 4 }}>via {r.summary || '—'}</div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', marginTop: 8, fontSize: 13.5 }}>
          <span><strong>{Math.round(r.distance_mi).toLocaleString('en-US')} mi</strong></span>
          <span>{formatDurationHm(r.duration_s)}</span>
          <span aria-label={`Arrives ${formatLocalDateTime(r.arrival_eta)}`}>Arrives {formatLocalTime(r.arrival_eta)}</span>
        </div>

        <div style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
            <span>Average risk <strong>{avg.toFixed(2)}</strong> / 4 · {nearestLevelWord(avg)}</span>
            <span style={{ color: 'var(--text-muted)' }}>{formatLocalDateTime(r.arrival_eta)}</span>
          </div>
          <div className="avg-bar" role="img" aria-label={`Average risk ${avg.toFixed(2)} of 4, ${nearestLevelWord(avg)}`}>
            <div style={{ width: `${(avg / 4) * 100}%`, background: categoryDef(Math.round(avg)).color }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 20, marginTop: 10 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>{fmtMiles(rm.severe ?? 0)} mi</div>
            <div className="hint" style={{ marginTop: 0 }}>Severe miles</div>
          </div>
          <div>
            <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>{fmtMiles(rm.high ?? 0)} mi</div>
            <div className="hint" style={{ marginTop: 0 }}>High miles</div>
          </div>
          {(rm.no_travel ?? 0) > 0 && (
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1, color: 'var(--risk-4)' }}>{fmtMiles(rm.no_travel)} mi</div>
              <div className="hint" style={{ marginTop: 0 }}>No Travel miles</div>
            </div>
          )}
        </div>

        <div
          className="stack-bar"
          style={{ marginTop: 10 }}
          role="img"
          aria-label={`Miles by risk: Low ${Math.round(rm.low ?? 0)}, Moderate ${Math.round(rm.moderate ?? 0)}, High ${Math.round(rm.high ?? 0)}, Severe ${Math.round(rm.severe ?? 0)}, No Travel ${Math.round(rm.no_travel ?? 0)}`}
        >
          {segs.map((s, i) => {
            const pct = Math.max(0, (s.miles / total) * 100);
            return pct > 0 ? <div key={s.key} style={{ width: `${pct}%`, background: CATEGORIES[i].color }} /> : null;
          })}
        </div>

        {r.reason && <div style={{ fontSize: 13, marginTop: 8 }}>{r.reason}</div>}
        {r.worst && (
          <div className="hint">
            Worst: {categoryDef(r.worst.category).label} at mile {Math.round(r.worst.mile)} · {formatLocalTime(r.worst.eta)}
          </div>
        )}
      </button>

      {p.isSelected && (
        <div style={{ padding: '0 14px 12px' }}>
          <h3 style={{ margin: '4px 0 6px', fontSize: 13 }}>Checkpoints</h3>
          <div style={{ overflowX: 'auto' }}>
            <table className="cp-table">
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
                {(r.checkpoints ?? []).map((cp) => (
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
                    <td>{formatLocalTime(cp.eta)}</td>
                    <td><CategoryChip category={cp.category} /></td>
                    <td>{cp.wind_mph?.toFixed?.(1) ?? cp.wind_mph}</td>
                    <td>{Number(cp.rain_in_hr ?? 0).toFixed(2)}</td>
                    <td>{Number(cp.snow_in_hr ?? 0).toFixed(2)}{cp.beyond_forecast ? ' *' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(r.checkpoints ?? []).some((c) => c.beyond_forecast) && (
            <div className="hint">* Beyond forecast horizon — last available hour used.</div>
          )}
        </div>
      )}
    </article>
  );
}

const RouteCard = memo(RouteCardInner);
export default RouteCard;
