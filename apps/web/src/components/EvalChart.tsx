'use client';
import { useState } from 'react';
import { metricValue } from '@/lib/format';

// One eval metric over its recorded runs (Phase J): a line with its gate as a
// dashed line, a crosshair on hover, and arrow keys when focused. Runs are
// evenly spaced (nightly runs and bursts of local ones share an axis). The page
// has the same numbers in a table.

export interface EvalPoint {
  label: string;
  value: number | null;
  alert: string | null;
}

const W = 320;
const H = 132;
const PAD = { left: 6, right: 66, top: 12, bottom: 20 };

export function EvalChart(props: { name: string; format?: 'pct' | 'num' | 'int' | 'usd'; gate?: ['>=' | '<=', number]; points: EvalPoint[] }) {
  const { name, format, gate, points } = props;
  const [at, setAt] = useState<number | null>(null);
  const known = points.flatMap((p) => p.value ?? []);
  const show = (v: number | null) => metricValue(v, format);
  if (!known.length) return <p className="muted text-sm">Never measured in these runs.</p>;

  const all = gate ? [...known, gate[1]] : known;
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const room = (hi - lo || Math.abs(hi) * 0.1 || 1) * 0.12;
  lo -= room;
  hi += room;
  const x = (i: number) => (points.length === 1 ? (PAD.left + W - PAD.right) / 2 : PAD.left + (i * (W - PAD.left - PAD.right)) / (points.length - 1));
  const y = (v: number) => PAD.top + ((hi - v) * (H - PAD.top - PAD.bottom)) / (hi - lo);

  // An unmeasured run leaves a gap rather than a line through a value nobody measured.
  const line = points
    .map((p, i) => (p.value === null ? '' : `${i > 0 && points[i - 1]!.value !== null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`))
    .join('');
  const last = points.findLastIndex((p) => p.value !== null);
  const lastY = y(points[last]!.value!);
  const gateY = gate ? y(gate[1]) : null;
  // Keep the gate's label clear of the latest value's.
  const gateLabelY = gateY === null ? null : Math.abs(gateY - lastY) < 12 ? lastY + (gateY >= lastY ? 12 : -12) : gateY;
  const shown = at === null ? null : points[at]!;

  const nearest = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setAt(best);
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        tabIndex={0}
        aria-label={`${name}: ${points.length} runs, latest ${show(points[last]!.value)}${gate ? `, gate ${gate[0] === '>=' ? 'at least' : 'at most'} ${show(gate[1])}` : ''}`}
        onPointerMove={(e) => nearest(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setAt(null)}
        onFocus={() => setAt((i) => i ?? points.length - 1)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (!step) return;
          e.preventDefault();
          setAt((i) => Math.min(points.length - 1, Math.max(0, (i ?? points.length - 1) + step)));
        }}
      >
        <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke="var(--line)" />
        {gateY !== null && (
          <>
            <line x1={PAD.left} x2={W - PAD.right} y1={gateY} y2={gateY} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="6 4" />
            <text x={W - PAD.right + 8} y={gateLabelY! + 3} fontSize={9} fill="var(--muted)">
              gate {show(gate![1])}
            </text>
          </>
        )}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={H - PAD.bottom} stroke="var(--muted)" strokeWidth={1} />}
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map(
          (p, i) =>
            p.value !== null &&
            (p.alert || i === last || i === at) && (
              <circle
                key={i}
                cx={x(i)}
                cy={y(p.value)}
                r={p.alert ? 5 : 4}
                fill={p.alert ? 'var(--bad)' : 'var(--accent)'}
                stroke="var(--surface)"
                strokeWidth={2}
              />
            ),
        )}
        <text x={W - PAD.right + 8} y={lastY + 3} fontSize={11} fontWeight={600} fill="var(--ink)">
          {show(points[last]!.value)}
        </text>
        <text x={PAD.left} y={H - 6} fontSize={9} fill="var(--muted)">
          {points[0]!.label}
        </text>
        {points.length > 1 && (
          <text x={W - PAD.right} y={H - 6} fontSize={9} textAnchor="end" fill="var(--muted)">
            {points[points.length - 1]!.label}
          </text>
        )}
      </svg>
      {shown && (
        <div
          role="status"
          className="card pointer-events-none absolute top-0 z-10 max-w-60 px-2 py-1 text-xs"
          style={x(at!) > W / 2 ? { right: `${100 - (x(at!) / W) * 100 + 3}%` } : { left: `${(x(at!) / W) * 100 + 3}%` }}
        >
          <strong>{show(shown.value)}</strong> <span className="muted">{shown.label}</span>
          {shown.alert && <span className="block">⚠ {shown.alert}</span>}
        </div>
      )}
    </div>
  );
}
