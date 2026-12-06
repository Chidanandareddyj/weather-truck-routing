import { useEffect, useRef, useState } from 'react';
import { geocodeSearch } from '../api/client';
import type { GeocodeSuggestion } from '../api/types';
import type { PlaceValue } from '../lib/validation';

interface Props {
  id: string;
  label: string;
  value: PlaceValue;
  onChange: (v: PlaceValue) => void;
  onTouch?: () => void;
  error?: string | null;
  focusPoint?: { lat: number; lng: number } | null;
}

export default function PlaceCombobox({ id, label, value, onChange, onTouch, error, focusPoint }: Props) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<GeocodeSuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const timer = useRef<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const seq = useRef(0);
  const pickedLabel = useRef<string | null>(null);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
    abort.current?.abort();
  }, []);

  function scheduleSearch(q: string) {
    if (timer.current) window.clearTimeout(timer.current);
    abort.current?.abort();
    if (q.trim().length < 3) {
      setOptions([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const mySeq = ++seq.current;
    timer.current = window.setTimeout(async () => {
      const ctrl = new AbortController();
      abort.current = ctrl;
      try {
        const results = await geocodeSearch(q.trim(), focusPoint ?? null, ctrl.signal);
        if (seq.current !== mySeq) return;
        setOptions(results);
        setActive(results.length ? 0 : -1);
        setOpen(true);
      } catch {
        if (seq.current === mySeq) setOptions([]);
      } finally {
        if (seq.current === mySeq) setLoading(false);
      }
    }, 300);
  }

  function pick(s: GeocodeSuggestion) {
    pickedLabel.current = s.label;
    onChange({ label: s.label, lat: s.lat, lng: s.lng });
    setOpen(false);
    setOptions([]);
    setActive(-1);
  }

  const listId = `${id}-listbox`;
  const errId = error ? `${id}-error` : undefined;

  return (
    <div className="place-field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="combo-wrap">
        <input
          id={id}
          type="text"
          className={`text-input${error ? ' field-invalid' : ''}`}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
          aria-describedby={errId}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          placeholder={label === 'Origin' ? 'City or address' : 'City or address'}
          value={value.label}
          onChange={(e) => {
            const text = e.target.value;
            setOpen(false);
            if (pickedLabel.current && text !== pickedLabel.current) pickedLabel.current = null;
            onChange({ label: text });
            scheduleSearch(text);
          }}
          onFocus={() => { if (options.length) setOpen(true); }}
          onBlur={() => { onTouch?.(); window.setTimeout(() => setOpen(false), 140); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) setOpen(true);
              setActive((a) => Math.min(options.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              if (open && active >= 0 && options[active]) { e.preventDefault(); pick(options[active]); }
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
        {open && options.length > 0 && (
          <ul id={listId} role="listbox" className="combo-list" aria-label={`${label} suggestions`}>
            {options.map((o, i) => (
              <li
                key={`${o.label}-${o.lat}-${o.lng}-${i}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'combo-active' : undefined}
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                onMouseEnter={() => setActive(i)}
              >
                {o.label}
              </li>
            ))}
          </ul>
        )}
      </div>
      {loading && <div className="hint" role="status">Searching places…</div>}
      {error && <div id={errId} className="err-text" role="alert">{error}</div>}
    </div>
  );
}
