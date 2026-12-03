// ponytail: crypto.randomUUID() is native on Workers. No uuid dep needed.
export const newId = () => crypto.randomUUID();

export const now = () => new Date().toISOString();

const RANGE_MONTHS = new Map([
  ['1m', 1],
  ['3m', 3],
  ['6m', 6],
  ['1y', 12],
]);

export const RANGE_LABELS = new Map([
  ['1m', 'Last 1 Month'],
  ['3m', 'Last 3 Months'],
  ['6m', 'Last 6 Months'],
  ['1y', 'Last 1 Year'],
  ['all', 'All Outstanding'],
]);

/** Validate ?range= against strict Map allowlist with UTC month-end clamping. */
export function parseRangeParam(raw, refDate = new Date()) {
  if (raw === undefined || raw === null || raw === '') {
    return { valid: true, range: 'all', cutoffISO: null };
  }
  if (typeof raw !== 'string' || !RANGE_LABELS.has(raw)) {
    return { valid: false, range: null, cutoffISO: null };
  }
  const months = RANGE_MONTHS.get(raw);
  if (!months) return { valid: true, range: 'all', cutoffISO: null };
  const y = refDate.getUTCFullYear();
  const m = refDate.getUTCMonth() - months;
  const d = refDate.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const cutoffISO = new Date(Date.UTC(
    y, m, Math.min(d, lastDay),
    refDate.getUTCHours(), refDate.getUTCMinutes(), refDate.getUTCSeconds(), refDate.getUTCMilliseconds()
  )).toISOString();
  return { valid: true, range: raw, cutoffISO };
}
