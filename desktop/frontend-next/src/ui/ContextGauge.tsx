import { useId, type CSSProperties, type ReactNode } from "react";
import type { ContextBreakdown } from "../port/port";
import type { ContextBar } from "../state/context_bar";
import { drawExtraContextBar, type ExtraContextBar } from "./ContextGaugeExtra";

const W = 92;
const END = W - 1.6;
const TICKS = 22;
const MAX_FOLDS = 5;
const PARTS = ["sys", "tool", "user", "reply", "output"] as const;

export interface ContextReading {
  /** Share of the way to compaction, or to capacity where compaction is off. */
  fill: number;
  /** The same share split by class, in PARTS order. */
  parts: number[];
}

export function contextReading(ctx: ContextBreakdown): ContextReading {
  const folds = ctx.compact_at > 0 && ctx.compact_at <= ctx.window;
  const end = folds ? ctx.compact_at : ctx.window;
  const fill = end > 0 ? Math.min(1, Math.max(0, (ctx.used || 0) / end)) : 0;
  const sizes = [ctx.system, ctx.tools, ctx.user, ctx.reply, ctx.output].map((n) => n || 0);
  const sum = sizes.reduce((a, n) => a + n, 0);
  return { fill, parts: sum > 0 ? sizes.map((n) => (n / sum) * fill) : [0, 0, 0, 0, fill] };
}

/** Stand-in figures for a menu row, chosen so every part of a design shows. */
export const SAMPLE_READING: ContextReading = { fill: 0.62, parts: [0.06, 0.09, 0.07, 0.13, 0.27] };
export const SAMPLE_FOLDS = 2;

type Ink = "base" | "talk" | "off" | "end";
const bar = (key: string | number, x: number, y: number, width: number, height: number, ink: Ink, rx = 0.75) => (
  <rect key={key} data-ink={ink} x={x.toFixed(2)} y={y} width={Math.max(0, width).toFixed(2)} height={height} rx={rx} />
);
const endMark = bar("end", END, 0.4, 1.6, 12.6, "end");

/** Two filled spans from x: what every request carries, then the conversation. */
function spans(x: number, width: number, base: number, fill: number, draw: (key: "base" | "talk", x: number, width: number) => ReactNode) {
  const kept = base * width;
  const gap = base > 0 ? 1 : 0;
  return [draw("base", x, kept), draw("talk", x + kept + gap, (fill - base) * width - gap)];
}

function ticks(x: number, count: number, base: number, fill: number) {
  const lit = fill > 0 ? Math.max(1, Math.round(fill * count)) : 0;
  const kept = base > 0 ? Math.max(1, Math.round(base * count)) : 0;
  const step = (END - x) / count;
  return Array.from({ length: count }, (_, i) => {
    const height = i === lit - 1 ? 12 : i % 5 === 0 ? 9 : 7;
    return bar(i, x + i * step, 13 - height, 2, height, i < lit ? (i < kept ? "base" : "talk") : "off");
  });
}

function pleats(folds: number) {
  const w = 3.4;
  return Array.from({ length: folds }, (_, i) => {
    const x = i * w * 2;
    return (
      <g key={`fold${i}`} data-fold="">
        <path data-ink="base" d={`M${x} 1L${x + w} 3.4V12.4L${x} 10Z`} />
        <path data-ink="shade" d={`M${x + w} 3.4L${x + w * 2} 1V10L${x + w} 12.4Z`} />
      </g>
    );
  });
}

const PART_HEIGHTS = [12, 10, 5, 7, 9];
function colouredTicks(fill: number, parts: number[]) {
  const lit = fill > 0 ? Math.max(1, Math.round(fill * TICKS)) : 0;
  const ends = parts.map((_, i) => parts.slice(0, i + 1).reduce((a, n) => a + n, 0) / (fill || 1));
  return Array.from({ length: TICKS }, (_, i) => {
    const x = i * (END / TICKS);
    if (i >= lit) return bar(i, x, 10, 2.2, 3, "off");
    const at = ends.findIndex((end) => (i + 0.5) / lit <= end);
    const part = at < 0 ? PARTS.length - 1 : at;
    const height = PART_HEIGHTS[part];
    return <rect key={i} data-part={PARTS[part]} x={x.toFixed(2)} y={13 - height} width={2.2} height={height} rx={0.75} />;
  });
}

const WORDS = [7, 11, 5, 9, 14, 4, 8, 12, 6, 10, 13, 5, 9, 7, 12, 8, 6, 11];
const LINES: { x: number; row: number; width: number }[] = [];
for (let row = 0, k = 0; row < 3; row++) {
  for (let x = 0; x < W - 3; ) {
    const word = WORDS[k++ % WORDS.length];
    const width = W - x - word < 6 ? W - x : word;
    LINES.push({ x, row, width });
    x += width + 2.2;
  }
}

function written(base: number, fill: number) {
  const total = W * 3;
  return LINES.flatMap(({ x, row, width }, i) => {
    const at = row * W + x;
    const y = 1.4 + row * 4.6;
    const on = Math.min(width, fill * total - at);
    const word = bar(i, x, y, width, 2.4, "off", 1.2);
    return on > 0 ? [word, bar(`on${i}`, x, y, on, 2.4, at < base * total ? "base" : "talk", 1.2)] : [word];
  });
}

function beads(base: number, fill: number) {
  return Array.from({ length: 20 }, (_, i) => {
    const on = Math.min(1, Math.max(0, fill * 20 - i));
    const ink: Ink = on === 0 ? "end" : i < Math.max(base > 0 ? 1 : 0, Math.round(base * 20)) ? "base" : "talk";
    return <circle key={i} data-ink={ink} data-empty={on === 0 ? "" : undefined} cx={(2.2 + i * 4.6).toFixed(2)} cy={7} r={(1.1 + on * 0.95).toFixed(2)} />;
  });
}

function drawing(look: Exclude<ContextBar, "circle">, { fill, parts }: ContextReading, folds: number, clip: string) {
  const base = parts[0] + parts[1];
  const kept = Math.min(MAX_FOLDS, Math.max(0, folds));
  switch (look) {
    case "folds": {
      const x = kept ? kept * 6.8 + 1 : 0;
      const width = END - 0.4 - x;
      return [...pleats(kept), bar("track", x, 2.4, width, 8, "off", 1), ...spans(x, width, base, fill, (key, at, w) => bar(key, at, 2.4, w, 8, key, 1)), endMark];
    }
    case "ruler":
      return [...ticks(0.5, TICKS, base, fill), endMark];
    case "folded-ruler": {
      const x = kept ? kept * 6.8 + 2 : 0.5;
      return [...pleats(kept), ...ticks(x, Math.round((END - x) / 4), base, fill), endMark];
    }
    case "coloured-ruler":
      return [...colouredTicks(fill, parts), endMark];
    case "layers":
      return [bar("track", 0, 6, END, 2, "off", 1), ...spans(0, END - 1, base, fill, (key, x, w) => key === "base" ? bar(key, x, 5, w, 4, key, 2) : bar(key, x, 2.5, w, 9, key, 2.5)), endMark];
    case "sheets": {
      const x = kept ? kept * 2.7 + 0.6 : 0;
      const width = END - 1 - x;
      return [
        ...Array.from({ length: kept }, (_, i) => <rect key={`fold${i}`} data-fold="" data-ink={i % 2 ? "shade" : "base"} x={(i * 2.7).toFixed(2)} y={3.6 - i * 0.5} width={1.7} height={7 + i} rx={0.8} />),
        bar("track", x, 1.4, width, 11, "off", 2), ...spans(x, width, base, fill, (key, at, w) => bar(key, at, 1.4, w, 11, key, 2)), endMark,
      ];
    }
    case "lines":
      return written(base, fill);
    case "beads":
      return [bar("string", 0, 6.4, W, 1.2, "off", 0.6), ...beads(base, fill)];
    case "corner": {
      const turn = 2.5 + Math.max(0, (fill - 0.7) / 0.3) * 8;
      return [
        <clipPath key="clip" id={clip}><path d={`M2 1.5H${W - turn}L${W} ${1.5 + turn}V12.5H2Q0 12.5 0 10.5V3.5Q0 1.5 2 1.5Z`} /></clipPath>,
        <g key="page" clipPath={`url(#${clip})`}>{bar("track", 0, 1.5, W, 11, "off", 0)}{spans(0, W, base, fill, (key, x, w) => bar(key, x, 1.5, w, 11, key, 0))}</g>,
        <path key="turn" data-ink="end" d={`M${W - turn} 1.5V${1.5 + turn}H${W}Z`} />,
      ];
    }
    default:
      return drawExtraContextBar(look as ExtraContextBar, { fill, parts }, folds, clip);
  }
}

/** The context reading as a picture; the percentage beside it is what is read out. */
export function ContextGauge({ look, reading, folds }: { look: ContextBar; reading: ContextReading; folds: number }) {
  const clip = useId();
  if (look === "circle") return <span className="studio-context-ring" style={{ "--fill": `${Math.round(reading.fill * 100)}%` } as CSSProperties} aria-hidden="true" />;
  return <svg className="ctxgauge" data-look={look} viewBox={`0 0 ${W} 14`} aria-hidden="true">{drawing(look, reading, folds, clip)}</svg>;
}
