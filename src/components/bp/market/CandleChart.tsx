import { useMemo, useState } from "react";
import type { Candle } from "@shared/types";
import type { Timeframe } from "@shared/market";
import { useWidth } from "@/components/bp/charts";
import { cn } from "@/lib/utils";
import { fmtPrice } from "@/lib/marketView";

/**
 * Candlestick chart with a volume pane. Up candles are hollow, down candles filled, so the
 * direction never depends on color alone. Every candle aggregates executed trades.
 */
export function CandleChart({ candles, tf, height = 420, className }: { candles: Candle[]; tf: Timeframe; height?: number; className?: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const axisW = 64;
  const padTop = 28;
  const timeH = 22;
  const volH = Math.round(height * 0.18);
  const gap = 8;
  const priceH = height - padTop - timeH - volH - gap;
  const plotW = Math.max(0, width - axisW);
  const slot = 9;
  const visible = useMemo(() => candles.slice(-Math.max(10, Math.floor(plotW / slot))), [candles, plotW]);
  const n = visible.length;
  const step = n ? plotW / n : slot;
  const body = Math.max(1, Math.min(14, Math.floor(step * 0.62)));

  const { lo, hi, ticks } = useMemo(() => {
    if (!n) return { lo: 0, hi: 1, ticks: [] as number[] };
    let l = Math.min(...visible.map((c) => c.l));
    let h = Math.max(...visible.map((c) => c.h));
    if (h === l) {
      h += Math.max(1, h * 0.01);
      l = Math.max(0, l - Math.max(1, l * 0.01));
    }
    const pad = (h - l) * 0.08;
    l -= pad;
    h += pad;
    const raw = (h - l) / 5;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const st = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw) ?? raw;
    const t: number[] = [];
    for (let v = Math.ceil(l / st) * st; v <= h; v += st) t.push(Math.round(v * 100) / 100);
    return { lo: l, hi: h, ticks: t };
  }, [visible, n]);
  const vmax = Math.max(1, ...visible.map((c) => c.v));
  const y = (p: number) => padTop + ((hi - p) / (hi - lo)) * priceH;
  const x = (i: number) => i * step + step / 2;
  const volTop = padTop + priceH + gap;

  const last = visible[n - 1];
  const prev = visible[n - 2];
  const lastUp = last && prev ? last.c >= prev.c : true;
  const shown = hover !== null ? visible[hover] : last;
  const timeFmt = (t: number) => {
    const d = new Date(t);
    if (tf === "D1") return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    if (tf === "H4" || tf === "H1") return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  };
  const labelEvery = Math.max(1, Math.ceil(90 / step));

  return (
    <div ref={ref} className={cn("relative select-none", className)} style={{ height }}>
      {shown && (
        <div className="pointer-events-none absolute left-0 top-0 z-10 flex flex-wrap gap-x-3 font-mono text-[11px] tabular-nums text-muted-foreground" aria-live="off">
          <span>{timeFmt(shown.t)}</span>
          <span>
            O <span className="text-foreground">{fmtPrice(shown.o)}</span>
          </span>
          <span>
            H <span className="text-foreground">{fmtPrice(shown.h)}</span>
          </span>
          <span>
            L <span className="text-foreground">{fmtPrice(shown.l)}</span>
          </span>
          <span>
            C <span className={shown.c >= shown.o ? "text-up" : "text-down"}>{fmtPrice(shown.c)}</span>
          </span>
          <span>
            V <span className="text-foreground">{shown.v.toLocaleString("en-US")}</span>
          </span>
        </div>
      )}
      {width > 0 && n > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Candlestick chart, ${n} candles, last price ${last ? fmtPrice(last.c) : "none"}`}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const i = Math.floor((e.clientX - r.left) / step);
            setHover(i >= 0 && i < n && e.clientX - r.left <= plotW ? i : null);
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={plotW} y1={y(t)} y2={y(t)} stroke="hsl(var(--foreground) / 0.06)" />
              <text x={plotW + 8} y={y(t) + 4} className="fill-muted-foreground font-mono text-[10px]">
                {fmtPrice(t)}
              </text>
            </g>
          ))}
          <line x1={plotW} x2={plotW} y1={padTop} y2={volTop + volH} stroke="hsl(var(--foreground) / 0.12)" />
          <line x1={0} x2={plotW} y1={volTop + volH} y2={volTop + volH} stroke="hsl(var(--foreground) / 0.12)" />

          {visible.map((c, i) => {
            const up = c.c >= c.o;
            const color = up ? "hsl(var(--up))" : "hsl(var(--down))";
            const top = y(Math.max(c.o, c.c));
            const bh = Math.max(1, Math.abs(y(c.o) - y(c.c)));
            return (
              <g key={c.t}>
                <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth={1} />
                <rect x={x(i) - body / 2 + 0.5} y={top + 0.5} width={Math.max(1, body - 1)} height={Math.max(1, bh - 1)} fill={up ? "hsl(var(--card))" : color} stroke={color} strokeWidth={1} />
                <rect x={x(i) - body / 2} y={volTop + volH - (c.v / vmax) * volH} width={body} height={(c.v / vmax) * volH} fill={color} opacity={0.35} />
                {i % labelEvery === 0 && i > 0 && (
                  <text x={x(i)} y={height - 6} textAnchor="middle" className="fill-muted-foreground font-mono text-[10px]">
                    {timeFmt(c.t)}
                  </text>
                )}
              </g>
            );
          })}

          {last && (
            <g>
              <line x1={0} x2={plotW} y1={y(last.c)} y2={y(last.c)} stroke={lastUp ? "hsl(var(--up))" : "hsl(var(--down))"} strokeDasharray="3 3" strokeWidth={1} />
              <rect x={plotW + 1} y={y(last.c) - 9} width={axisW - 2} height={18} rx={3} fill={lastUp ? "hsl(var(--up))" : "hsl(var(--down))"} />
              <text x={plotW + 8} y={y(last.c) + 4} className="font-mono text-[10px]" fill="hsl(var(--card))">
                {fmtPrice(last.c)}
              </text>
            </g>
          )}

          {hover !== null && visible[hover] && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={padTop} y2={volTop + volH} stroke="hsl(var(--foreground) / 0.35)" strokeDasharray="2 3" />
            </g>
          )}
        </svg>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{width > 0 ? "No trades yet. The first fill starts the chart" : null}</div>
      )}
    </div>
  );
}
