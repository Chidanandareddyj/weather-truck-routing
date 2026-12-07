import PlaceCombobox from './PlaceCombobox';
import { SAMPLE_INTERVALS, type SampleInterval, type TripFormValues, type FieldKey } from '../lib/validation';
import { browserTimeZone } from '../lib/time';

interface Props {
  values: TripFormValues;
  onChange: (v: TripFormValues) => void;
  errors: Partial<Record<FieldKey, string>>;
  onTouch: (k: FieldKey) => void;
  onSubmit: () => void;
  loading: boolean;
  onExample: () => void;
  onExampleSeattle?: () => void;
  demoEnabled: boolean;
  demoScenario: string;
  onDemoScenario: (s: string) => void;
}

const LOAD_PRESETS = [10000, 30000, 40000, 80000];

function loadRule(load: number): string {
  if (!Number.isFinite(load)) return '≤ 30,000 lb: standard wind bands (≥55 mph No Travel)';
  if (load > 40000) return '> 40,000 lb: wind 35+ mph = at least Severe';
  if (load > 30000) return '> 30,000 lb: wind 45+ mph = No Travel';
  return '≤ 30,000 lb: standard wind bands (≥55 mph No Travel)';
}

export default function TripForm(p: Props) {
  const { values: v, onChange } = p;
  return (
    <form
      className="trip-form"
      aria-label="Trip details"
      onSubmit={(e) => { e.preventDefault(); p.onSubmit(); }}
      noValidate
    >
      <div className="field-stack">
        <div className="place-row">
          <span className="pin-glyph pin-a" aria-hidden="true">A</span>
          <PlaceCombobox
            id="origin"
            label="Origin"
            value={v.origin}
            focusPoint={v.destination.lat != null && v.destination.lng != null ? { lat: v.destination.lat, lng: v.destination.lng } : null}
            error={p.errors.origin ?? null}
            onTouch={() => p.onTouch('origin')}
            onChange={(place) => onChange({ ...v, origin: place })}
          />
        </div>

        <div className="swap-row">
          <button
            type="button"
            className="swap-btn"
            aria-label="Swap origin and destination"
            title="Swap origin and destination"
            onClick={() => onChange({ ...v, origin: v.destination, destination: v.origin })}
          >
            ⇅
          </button>
        </div>

        <div className="place-row">
          <span className="pin-glyph pin-b" aria-hidden="true">B</span>
          <PlaceCombobox
            id="destination"
            label="Destination"
            value={v.destination}
            focusPoint={v.origin.lat != null && v.origin.lng != null ? { lat: v.origin.lat, lng: v.origin.lng } : null}
            error={p.errors.destination ?? null}
            onTouch={() => p.onTouch('destination')}
            onChange={(place) => onChange({ ...v, destination: place })}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="departure">Departure date &amp; time</label>
          <input
            id="departure"
            type="datetime-local"
            className={`text-input mono-input${p.errors.departure ? ' field-invalid' : ''}`}
            value={v.departureLocal}
            aria-describedby={p.errors.departure ? 'departure-error dep-hint' : 'dep-hint'}
            aria-invalid={p.errors.departure ? true : undefined}
            onChange={(e) => onChange({ ...v, departureLocal: e.target.value })}
            onBlur={() => p.onTouch('departure')}
          />
          <div id="dep-hint" className="hint">Times in {browserTimeZone()}, your browser’s zone.</div>
          {p.errors.departure && <div id="departure-error" className="err-text" role="alert">{p.errors.departure}</div>}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="load">Load weight (lb)</label>
          <input
            id="load"
            type="number"
            className={`text-input mono-input${p.errors.load ? ' field-invalid' : ''}`}
            min={1}
            max={200000}
            step={500}
            inputMode="numeric"
            value={Number.isFinite(v.loadWeightLb) ? v.loadWeightLb : ''}
            aria-describedby={p.errors.load ? 'load-error load-hint' : 'load-hint'}
            aria-invalid={p.errors.load ? true : undefined}
            onChange={(e) => onChange({ ...v, loadWeightLb: e.target.value === '' ? NaN : Number(e.target.value) })}
            onBlur={() => p.onTouch('load')}
          />
          <div className="seg-control load-presets" role="group" aria-label="Quick load weights">
            {LOAD_PRESETS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={v.loadWeightLb === c}
                aria-label={`${c.toLocaleString('en-US')} lb`}
                onClick={() => onChange({ ...v, loadWeightLb: c })}
              >
                {c / 1000}k
              </button>
            ))}
          </div>
          <div id="load-hint" className="load-rule">{loadRule(v.loadWeightLb)}</div>
          {p.errors.load && <div id="load-error" className="err-text" role="alert">{p.errors.load}</div>}
        </div>

        <div className="field">
          <span className="field-label" id="interval-label">Weather sample interval</span>
          <div className="seg-control" role="group" aria-labelledby="interval-label">
            {SAMPLE_INTERVALS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={v.sampleIntervalMiles === n}
                onClick={() => onChange({ ...v, sampleIntervalMiles: n as SampleInterval })}
              >
                {n} mi
              </button>
            ))}
          </div>
          <div className="hint">Weather is checked at the truck’s arrival time at each checkpoint.</div>
        </div>

        {p.demoEnabled && (
          <div className="field">
            <label className="field-label" htmlFor="demo-scenario">
              Demo weather{' '}
              {p.demoScenario && <span className="badge badge-info">Demo weather</span>}
            </label>
            <select
              id="demo-scenario"
              className="text-input"
              value={p.demoScenario}
              onChange={(e) => p.onDemoScenario(e.target.value)}
            >
              <option value="">Real weather</option>
              <option value="windy">Windy demo</option>
              <option value="blizzard">Blizzard demo</option>
              <option value="storm">Storm demo</option>
            </select>
            <div className="hint">Synthetic demo weather replaces the real forecast and is clearly labeled on screen.</div>
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={p.loading}>
          {p.loading ? 'Working…' : 'Find safest route'}
        </button>

        <div className="example-chips" aria-label="Example trips">
          <button
            type="button"
            className="chip-btn"
            aria-label="Try example trip — Chicago → Denver (1,005 mi)"
            onClick={p.onExample}
          >
            Chicago → Denver (1,005 mi)
          </button>
          {p.onExampleSeattle && (
            <button
              type="button"
              className="chip-btn"
              aria-label="Example trip — Seattle → Tacoma (short)"
              onClick={p.onExampleSeattle}
            >
              Seattle → Tacoma (short)
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
