/**
 * Small, dependency-free SVG charts for QuestPulse analytics.
 * Spec: 2px lines, ≥8px markers, 4px rounded data-ends on the baseline, 2px gaps between bars,
 * recessive grid, hover tooltip on every chart, legend for ≥2 series (+ direct labels), table view.
 * Colors come from validated CSS tokens --opt-1…--opt-6 (light and dark stepped separately).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const optColor = (i: number) => `hsl(var(--opt-${(i % 6) + 1}))`;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((entries) => setW(Math.floor(entries[0]?.contentRect.width ?? 0)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Axis max with exact gridline labels at 0, ½ and max (even for small counts, so ½ is whole). */
function niceMax(v: number) {
  if (v <= 2) return 2;
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const shortDate = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border bg-popover px-2.5 py-1.5 text-xs shadow-md" style={{ left, top: y - 8 }} role="status">
      {children}
    </div>
  );
}

function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none hover:text-foreground">Table view</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={cn("py-1 font-medium", i > 0 && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="text-foreground">
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border/60">
                {r.map((c, j) => (
                  <td key={j} className={cn("py-1 tabular-nums", j > 0 && "text-right")}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Single-series daily bars (e.g. votes per day). */
export function DailyBars({ data, label, height = 180 }: { data: { date: string; votes: number }[]; label: string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 28, r: 4, t: 10, b: 22 };
  const max = niceMax(Math.max(0, ...data.map((d) => d.votes)));
  const innerW = Math.max(0, width - pad.l - pad.r);
  const innerH = height - pad.t - pad.b;
  const slot = data.length ? innerW / data.length : 0;
  const barW = Math.max(2, slot - 2); // 2px gap between adjacent bars
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const tickEvery = width < 520 ? Math.ceil(data.length / 4) : Math.ceil(data.length / 7);

  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height }} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`${label}, last ${data.length} days`}>
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(max * t)} y2={y(max * t)} stroke="hsl(var(--foreground) / 0.07)" />
                <text x={pad.l - 6} y={y(max * t) + 3.5} textAnchor="end" fontSize="10" fill="hsl(var(--muted-foreground))">
                  {Math.round(max * t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = pad.l + i * slot + 1;
              const h = Math.max(d.votes ? 3 : 0, (d.votes / max) * innerH);
              const r = Math.min(4, barW / 2, h);
              const top = pad.t + innerH - h;
              // rounded top (data end), square on the baseline
              const path = h
                ? `M${x},${pad.t + innerH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${pad.t + innerH} Z`
                : "";
              return (
                <g key={d.date}>
                  {path && <path d={path} fill="hsl(var(--opt-1))" opacity={hover === null || hover === i ? 1 : 0.45} />}
                  {i % tickEvery === 0 && (
                    <text x={x + barW / 2} y={height - 6} textAnchor="middle" fontSize="10" fill="hsl(var(--muted-foreground))">
                      {shortDate(d.date)}
                    </text>
                  )}
                  {/* hit target larger than the mark */}
                  <rect x={pad.l + i * slot} y={pad.t} width={slot} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={-1} />
                </g>
              );
            })}
            <line x1={pad.l} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke="hsl(var(--foreground) / 0.18)" />
          </svg>
        )}
        {hover !== null && data[hover] && (
          <Tooltip x={pad.l + hover * slot + slot / 2} y={y(data[hover].votes)} width={width}>
            <div className="text-muted-foreground">{shortDate(data[hover].date)}</div>
            <div className="font-semibold tabular-nums">
              {data[hover].votes} vote{data[hover].votes === 1 ? "" : "s"}
            </div>
          </Tooltip>
        )}
      </div>
      <TableView caption={label} head={["Date", "Votes"]} rows={data.map((d) => [shortDate(d.date), d.votes])} />
    </div>
  );
}

/** Multi-series line chart with crosshair tooltip, legend and direct end labels (≤4 series). */
export function LinesChart({ dates, series, label, height = 220, valueLabel = "votes" }: { dates: string[]; series: { id: string; label: string; values: number[] }[]; label: string; height?: number; valueLabel?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const direct = series.length <= 4 && width >= 420;
  const pad = { l: 28, r: direct ? 64 : 10, t: 12, b: 22 };
  const n = Math.max(dates.length, 1);
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const innerW = Math.max(0, width - pad.l - pad.r);
  const innerH = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const tickIdx = Array.from(new Set(n <= 1 ? [0] : width < 520 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1]));

  // Spread end labels so they never collide.
  const ends = series.map((s, i) => ({ i, label: s.label, y: y(s.values[s.values.length - 1] ?? 0) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  // keep labels inside the plot: shift the stack up if it ran past the baseline
  const overflow = ends.length ? ends[ends.length - 1].y - (pad.t + innerH - 6) : 0;
  if (overflow > 0) ends.forEach((e) => (e.y -= overflow));

  function onMove(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = n === 1 ? 0 : Math.round(((px - pad.l) / innerW) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  }

  return (
    <div>
      {series.length >= 2 && (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden>
          {series.map((s, i) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ background: optColor(i) }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div ref={ref} className="relative w-full" style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label}>
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={pad.l + innerW} y1={y(max * t)} y2={y(max * t)} stroke="hsl(var(--foreground) / 0.07)" />
                <text x={pad.l - 6} y={y(max * t) + 3.5} textAnchor="end" fontSize="10" fill="hsl(var(--muted-foreground))">
                  {Math.round(max * t)}
                </text>
              </g>
            ))}
            {tickIdx.map((i) => (
              <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle"} fontSize="10" fill="hsl(var(--muted-foreground))">
                {dates[i] ? shortDate(dates[i]) : ""}
              </text>
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + innerH} stroke="hsl(var(--foreground) / 0.25)" strokeDasharray="3 3" />}
            {series.map((s, si) => {
              const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
              const last = s.values.length - 1;
              return (
                <g key={s.id}>
                  <path d={d} fill="none" stroke={optColor(si)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {last >= 0 && <circle cx={x(last)} cy={y(s.values[last])} r={4} fill={optColor(si)} stroke="hsl(var(--card))" strokeWidth={2} />}
                  {hover !== null && s.values[hover] !== undefined && <circle cx={x(hover)} cy={y(s.values[hover])} r={4} fill={optColor(si)} stroke="hsl(var(--card))" strokeWidth={2} />}
                </g>
              );
            })}
            {direct &&
              ends.map((e) => (
                <text key={e.i} x={pad.l + innerW + 8} y={e.y + 3.5} fontSize="11" fill="hsl(var(--foreground))">
                  {e.label.length > 9 ? e.label.slice(0, 8) + "…" : e.label}
                </text>
              ))}
          </svg>
        )}
        {hover !== null && dates[hover] && (
          <Tooltip x={x(hover)} y={pad.t + 8} width={width}>
            <div className="mb-0.5 text-muted-foreground">{shortDate(dates[hover])}</div>
            {series.map((s, i) => (
              <div key={s.id} className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: optColor(i) }} aria-hidden />
                <span>{s.label}</span>
                <span className="ml-auto pl-3 font-semibold tabular-nums">{s.values[hover]}</span>
              </div>
            ))}
          </Tooltip>
        )}
      </div>
      <TableView caption={label} head={["Date", ...series.map((s) => `${s.label} (${valueLabel})`)]} rows={dates.map((d, i) => [shortDate(d), ...series.map((s) => s.values[i] ?? 0)])} />
    </div>
  );
}

/** Horizontal share bar for a forecast's options: 2px gaps between segments, labels in text ink. */
export function ShareBar({ options, counts, total, className }: { options: { id: string; label: string }[]; counts: Record<string, number>; total: number; className?: string }) {
  if (!total) return <div className={cn("h-2 w-full rounded-full bg-foreground/[0.07]", className)} aria-label="No votes yet" />;
  return (
    <div className={cn("flex h-2 w-full gap-[2px] overflow-hidden rounded-full", className)} role="img" aria-label={options.map((o) => `${o.label} ${Math.round(((counts[o.id] ?? 0) / total) * 100)}%`).join(", ")}>
      {options.map((o, i) => {
        const pct = ((counts[o.id] ?? 0) / total) * 100;
        return pct > 0 ? <span key={o.id} className="h-full transition-[width] duration-500 ease-smooth" style={{ width: `${pct}%`, background: optColor(i) }} title={`${o.label}: ${counts[o.id] ?? 0}`} /> : null;
      })}
    </div>
  );
}
