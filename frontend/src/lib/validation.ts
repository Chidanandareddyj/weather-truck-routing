import { fromLocalInputValue } from './time';

export const MIN_LOAD_LB = 1;
export const MAX_LOAD_LB = 200_000;
export const SAMPLE_INTERVALS = [10, 25, 50] as const;
export type SampleInterval = (typeof SAMPLE_INTERVALS)[number];

export interface PlaceValue {
  label: string;
  lat?: number;
  lng?: number;
}

export interface TripFormValues {
  origin: PlaceValue;
  destination: PlaceValue;
  departureLocal: string; // value of datetime-local input
  loadWeightLb: number;
  sampleIntervalMiles: SampleInterval;
}

export type FieldKey = 'origin' | 'destination' | 'departure' | 'load';

export function validatePlace(v: PlaceValue | undefined | null, label: string): string | null {
  if (!v || !v.label.trim()) return `${label} is required — type a city or address.`;
  if (v.lat != null && v.lng != null) {
    if (!Number.isFinite(v.lat) || v.lat < -90 || v.lat > 90) return `${label} location is invalid.`;
    if (!Number.isFinite(v.lng) || v.lng < -180 || v.lng > 180) return `${label} location is invalid.`;
  }
  return null;
}

export function validateDeparture(value: string, now: Date = new Date()): string | null {
  if (!value) return 'Departure date and time are required.';
  const d = fromLocalInputValue(value);
  if (!d) return 'Departure date and time are invalid.';
  const min = now.getTime() - 3600_000;
  const max = now.getTime() + 14 * 24 * 3600_000;
  if (d.getTime() < min) return 'Departure cannot be more than 1 hour in the past. Pick a time from now on.';
  if (d.getTime() > max) return 'Departure must be within the next 14 days (forecast limit).';
  return null;
}

export function validateLoad(n: number): string | null {
  if (!Number.isFinite(n) || !Number.isInteger(n)) return 'Enter the load weight in pounds (whole number).';
  if (n < MIN_LOAD_LB || n > MAX_LOAD_LB) return `Load must be between 1 and 200,000 lb.`;
  return null;
}

export function validateInterval(n: number): string | null {
  return (SAMPLE_INTERVALS as readonly number[]).includes(n) ? null : 'Sample interval must be 10, 25 or 50 miles.';
}

export function validateTrip(values: TripFormValues): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {};
  const o = validatePlace(values.origin, 'Origin');
  if (o) errors.origin = o;
  const d = validatePlace(values.destination, 'Destination');
  if (d) errors.destination = d;
  const dep = validateDeparture(values.departureLocal);
  if (dep) errors.departure = dep;
  const load = validateLoad(values.loadWeightLb);
  if (load) errors.load = load;
  return errors;
}

export function samePlaceKey(a: PlaceValue, b: PlaceValue): boolean {
  if (a.lat != null && b.lat != null && a.lng != null && b.lng != null) {
    return Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4;
  }
  return a.label.trim().toLowerCase() === b.label.trim().toLowerCase();
}
