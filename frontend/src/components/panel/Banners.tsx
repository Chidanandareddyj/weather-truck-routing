import { plainError } from '../../lib/errors';
import { ERROR_KIND_COPY, type ErrorKind } from '../../lib/errorKind';
import { CATEGORIES } from '../../lib/categories';

export interface BannerWarning {
  code: string;
  message: string;
}

interface BannersProps {
  warnings: BannerWarning[];
  demoScenario?: string;
  fewerThan3?: boolean;
  routesCount?: number;
  allNoTravel?: boolean;
  heatError?: string | null;
  onRetryHeatmap?: () => void;
  onDepartOffset?: (hours: number) => void;
}

export function BannerList(p: BannersProps) {
  const fewer = p.warnings.find((w) => w.code === 'FEWER_THAN_3_ROUTES');
  const fallback = p.warnings.find((w) => w.code === 'WEATHER_FALLBACK_PROVIDER');
  const stale = p.warnings.filter((w) => w.code === 'STALE_WHILE_ERROR');

  return (
    <div className="banner-list" aria-label="Trip notices">
      {p.demoScenario && (
        <div className="banner banner-info banner-loud" role="alert">
          <span className="banner-icon" aria-hidden="true">ℹ</span>
          <span>
            SYNTHETIC DEMO WEATHER — {p.demoScenario.toUpperCase()} scenario. Not real forecast data.
          </span>
        </div>
      )}

      {fallback && (
        <div className="banner banner-info" role="status">
          <span className="banner-icon" aria-hidden="true">ℹ</span>
          <span>{fallback.message}</span>
        </div>
      )}

      {stale.map((w, i) => (
        <div key={`stale-${i}`} className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">⚠</span>
          <span>{w.message}</span>
        </div>
      ))}

      {(p.fewerThan3 || fewer) && (
        <div className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">⚠</span>
          <span>
            {fewer?.message ??
              `Only ${p.routesCount ?? 0} route${p.routesCount === 1 ? '' : 's'} available for this trip.`}
          </span>
        </div>
      )}

      {p.allNoTravel && (
        <div className="banner banner-notravel" role="alert">
          <span className="banner-icon" aria-hidden="true">⚑</span>
          <span className="banner-notravel-text">
            <strong>No route is clear at the forecast arrival times.</strong> Every route has No Travel
            miles — consider another departure time.
            {p.onDepartOffset && (
              <span className="banner-quick">
                <button type="button" className="banner-btn" onClick={() => p.onDepartOffset?.(6)}>
                  Depart +6 h
                </button>
                <button type="button" className="banner-btn" onClick={() => p.onDepartOffset?.(12)}>
                  Depart +12 h
                </button>
                <button type="button" className="banner-btn" onClick={() => p.onDepartOffset?.(24)}>
                  Depart +24 h
                </button>
              </span>
            )}
          </span>
        </div>
      )}

      {p.heatError && (
        <div className="banner banner-warn" role="alert">
          <span className="banner-icon" aria-hidden="true">⚠</span>
          <span>
            <strong>Forecast heatmap unavailable.</strong> {p.heatError}
            {p.onRetryHeatmap && (
              <span className="banner-quick">
                <button type="button" className="banner-btn" onClick={p.onRetryHeatmap}>
                  Retry forecast frames
                </button>
              </span>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

interface ErrorCardProps {
  code: string;
  message?: string;
  kind?: ErrorKind | null;
  onRetry: () => void;
}

/** Inline panel error card: icon + title + cause + Retry, per error kind. */
export function ErrorCard(p: ErrorCardProps) {
  const fromPlain = p.kind && p.kind !== 'OTHER' ? plainError(p.kind, p.message) : plainError(p.code, p.message);
  const generic = fromPlain.title === 'Something went wrong';
  const copy = generic && p.kind ? ERROR_KIND_COPY[p.kind] : { title: `${fromPlain.title}.`, detail: fromPlain.detail };
  return (
    <div className="error-card" role="alert">
      <span className="error-card-icon" aria-hidden="true">⛔</span>
      <div className="error-card-body">
        <strong>{copy.title}</strong>
        <div className="error-card-detail">{copy.detail}</div>
        <button type="button" className="btn-secondary btn-small" onClick={p.onRetry}>
          Retry
        </button>
      </div>
    </div>
  );
}

interface LoadingCardProps {
  phase: 'routing' | 'weather' | 'heatmap' | null;
  stage: string;
  cold: boolean;
}

/** 3-step loading status (Routing -> Weather -> Heatmap) + skeleton cards. */
export function LoadingCard(p: LoadingCardProps) {
  const phaseIdx = p.phase === 'routing' ? 0 : p.phase === 'weather' ? 1 : p.phase === 'heatmap' ? 2 : -1;
  return (
    <div className="card" role="status" aria-label="Loading">
      <div className="loading-steps" aria-label={p.stage || 'Working'}>
        {['Routing', 'Weather', 'Heatmap'].map((label, i) => (
          <span key={label} className={i < phaseIdx ? 'step-done' : i === phaseIdx ? 'step-current' : ''}>
            {label} {i < phaseIdx ? '✓' : i === phaseIdx ? <span className="step-spin" aria-hidden="true">◌</span> : '○'}
          </span>
        ))}
      </div>
      <div className="stage-text">{p.stage || 'Working…'}</div>
      {p.cold && <div className="cold-text">Waking the server (about 1 minute)…</div>}
      <div className="indeterminate" />
      <div className="skel-stack" aria-hidden="true">
        <div className="skel skel-hero" />
        <div className="skel skel-card" />
        <div className="skel skel-card" />
      </div>
    </div>
  );
}

/** "How risk is scored" explainer + attributions footer block. */
export function HowScored(props: { attribution?: string }) {
  return (
    <>
      <details className="how-details">
        <summary className="how-summary">How risk is scored</summary>
        <div className="how-body">
          <div>Each checkpoint uses the worst of wind, rain and snow at the truck’s arrival hour:</div>
          <ul>
            {CATEGORIES.map((c) => (
              <li key={c.index}><strong>{c.label}:</strong> {c.thresholdWords}</li>
            ))}
          </ul>
          <div><strong>Load rules (wind only):</strong> ≥55 mph → No Travel (any load); 45–54 mph &amp; load &gt;30,000 lb → No Travel; 35–44 mph &amp; load &gt;40,000 lb → at least Severe.</div>
          <div>Routes rank by fewest No Travel miles, then Severe, then High, then lowest average risk (0–4, distance-weighted), then shortest time.</div>
          <div>Assumptions: ETAs are free-flow (no traffic or rest stops); forecast hour is the nearest hour to arrival; slider frames start at departure floored to the hour; departure must be within the next 14 days. Load weight changes only raise risk, never lower it. Clear on the heatmap = Low.</div>
        </div>
      </details>
      <footer className="panel-footer">
        <span>Weather data by Open-Meteo.com (CC BY 4.0) · Routing &amp; geocoding by OpenRouteService · Map © OpenStreetMap contributors / OpenFreeMap · MapLibre GL</span>
        {props.attribution ? <span>{props.attribution}</span> : null}
      </footer>
    </>
  );
}

export default BannerList;
