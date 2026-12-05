// Local-time formatting helpers. All UI times use the browser time zone
// via Intl.DateTimeFormat, with the zone abbreviation shown.

const dtfBase: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

function tzAbbreviation(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZoneName: 'short',
      hour: 'numeric',
    }).formatToParts(date);
    const tz = parts.find((p) => p.type === 'timeZoneName');
    return tz ? tz.value : '';
  } catch {
    return '';
  }
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'local time';
  } catch {
    return 'local time';
  }
}

export function parseDate(input: string | Date | null | undefined): Date | null {
  if (input == null) return null;
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Sun 6 Dec, 3:00 PM EST" in the browser zone. */
export function formatLocalDateTime(input: string | Date | null | undefined): string {
  const d = parseDate(input);
  if (!d) return '—';
  const parts = new Intl.DateTimeFormat('en-US', dtfBase).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const core = `${get('weekday')} ${get('day')} ${get('month')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')}`;
  const tz = tzAbbreviation(d);
  return tz ? `${core} ${tz}` : core;
}

/** "3:00 PM EST" */
export function formatLocalTime(input: string | Date | null | undefined): string {
  const d = parseDate(input);
  if (!d) return '—';
  // NOTE: no `dayPeriod` option here — valid values are only
  // 'narrow' | 'short' | 'long', and en-US hour formatting already
  // includes AM/PM. ('2-digit' throws a RangeError in Chrome.)
  const s = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
  const tz = tzAbbreviation(d);
  return tz ? `${s} ${tz}` : s;
}

/** Full slider label: "Sun 6 Dec, 3:00 PM EST · +7 h after departure" */
export function formatSliderLabel(
  departure: Date | string | null | undefined,
  hoursAfter: number,
): string {
  const dep = parseDate(departure);
  if (!dep) return '—';
  const at = new Date(dep.getTime() + hoursAfter * 3600_000);
  return `${formatLocalDateTime(at)} · +${hoursAfter} h after departure`;
}

/** "12 h 20 m" from seconds. */
export function formatDurationHm(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '—';
  const mins = Math.round(totalSeconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} m`;
  return `${h} h ${String(m).padStart(2, '0')} m`;
}

export function nextFullHour(from: Date = new Date()): Date {
  const d = new Date(from);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Date -> value for <input type="datetime-local"> (local wall clock). */
export function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromLocalInputValue(value: string): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Date -> ISO string carrying the local UTC offset, e.g. 2026-12-06T15:00:00-06:00 */
export function toOffsetISOString(d: Date): string {
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const base = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  return `${base}${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

export function floorHourUTC(d: Date): Date {
  const c = new Date(d);
  c.setUTCMinutes(0, 0, 0);
  return c;
}

export function floorHourUTCISO(input: Date | string): string {
  const d = parseDate(input) ?? new Date();
  return floorHourUTC(d).toISOString();
}

export function addHours(d: Date, hours: number): Date {
  return new Date(d.getTime() + hours * 3600_000);
}

export function formatMiles(mi: number): string {
  if (!Number.isFinite(mi)) return '—';
  return `${Math.round(mi).toLocaleString('en-US')} mi`;
}
