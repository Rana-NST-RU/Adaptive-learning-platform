// Small display formatters for the admin console (Step 56).

/** 1234 → "1.2K", 3_400_000 → "3.4M". */
export function compact(n: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

/** Estimated dollars: "$0.0042" under a cent, "$1.23" above. Null (unpriced model) → "—". */
export function usd(n: number | null): string {
  if (n === null) return '—';
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function when(d: Date | string): string {
  return new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
}

/** An eval metric's value in its own unit (the eval reports and the admin console). */
export function metricValue(v: number | null, f: 'pct' | 'num' | 'int' | 'usd' = 'num'): string {
  if (v === null || !Number.isFinite(v)) return 'n/a';
  switch (f) {
    case 'pct':
      return `${(v * 100).toFixed(1)}%`;
    case 'int':
      return String(Math.round(v));
    case 'usd':
      return `$${v.toFixed(3)}`;
    default:
      return v.toFixed(3);
  }
}
