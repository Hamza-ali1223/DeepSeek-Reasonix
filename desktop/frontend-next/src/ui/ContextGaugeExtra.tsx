import type { ReactNode } from "react";
import type { ContextReading } from "./ContextGauge";

const W = 92;
const END = W - 1.6;
const MAX_FOLDS = 5;

export type ExtraContextBar = "tape" | "nib" | "dominoes" | "stitches" | "spring" | "spirit-level" | "smoked-glass";

const endMark = <rect key="end" data-ink="end" x={END.toFixed(2)} y={0.4} width={1.6} height={12.6} rx={0.75} />;

function coilPath(x0: number, x1: number, turns: number, topY: number, botY: number): string {
  if (x1 - x0 < 1) return "";
  const step = (x1 - x0) / turns;
  let d = `M ${x0.toFixed(2)} 7`;
  for (let i = 0; i < turns; i++) {
    const xm = x0 + (i + 0.5) * step;
    const xe = x0 + (i + 1) * step;
    d += ` L ${xm.toFixed(2)} ${(i % 2 === 0 ? topY : botY).toFixed(2)}`;
    if (i === turns - 1) d += ` L ${xe.toFixed(2)} 7`;
  }
  return d;
}

function hubSpokes(cx: number, cy: number, rot: number, key: string) {
  return (
    <g key={key} transform={`rotate(${rot.toFixed(1)} ${cx} ${cy})`}>
      {[0, 1, 2].map((k) => {
        const a = (k * 120 * Math.PI) / 180;
        return (
          <line
            key={k}
            data-stroke="end"
            x1={cx}
            y1={cy}
            x2={(cx + Math.cos(a) * 1.8).toFixed(2)}
            y2={(cy + Math.sin(a) * 1.8).toFixed(2)}
            strokeWidth={0.85}
            strokeLinecap="round"
          />
        );
      })}
    </g>
  );
}

export function drawExtraContextBar(look: ExtraContextBar, { fill, parts }: ContextReading, folds: number, uid: string): ReactNode {
  const base = parts[0] + parts[1];
  const kept = Math.min(MAX_FOLDS, Math.max(0, folds));

  switch (look) {
    case "tape": {
      const lCx = 14;
      const rCx = 78;
      const cy = 7;
      const minR = 2.6;
      const maxR = 6.2;
      const lOuter = minR + Math.sqrt(fill) * (maxR - minR);
      const lBase = minR + Math.sqrt(base) * (maxR - minR);
      const rOuter = minR + Math.sqrt(Math.max(0, 1 - fill)) * (maxR - minR);
      const rot = fill * 240;
      const baseSpan = base * 64;
      const talkSpan = Math.max(0, (fill - base) * 64);
      return [
        <rect key="bridge" data-ink="off" x={14} y={11.6} width={64} height={1.2} rx={0.6} />,
        baseSpan > 0 && <rect key="bspan" data-ink="base" x={14} y={11.4} width={baseSpan.toFixed(2)} height={1.6} rx={0.7} />,
        talkSpan > 0 && <rect key="tspan" data-ink="talk" x={(14 + baseSpan).toFixed(2)} y={11.4} width={talkSpan.toFixed(2)} height={1.6} rx={0.7} />,
        ...Array.from({ length: kept }, (_, i) => (
          <rect key={`fold${i}`} data-fold="" data-ink={i % 2 ? "shade" : "end"} x={28 + i * 9} y={9.2} width={1.7} height={4.2} rx={0.6} />
        )),
        <line key="guide" data-stroke="off" x1={22} y1={7} x2={70} y2={7} strokeWidth={0.85} strokeDasharray="2 2.4" />,
        <circle key="lbg" data-ink="off" cx={lCx} cy={cy} r={maxR} opacity={0.32} />,
        fill > 0 && <circle key="ltalk" data-ink="talk" cx={lCx} cy={cy} r={lOuter.toFixed(2)} />,
        base > 0 && <circle key="lbase" data-ink="base" cx={lCx} cy={cy} r={lBase.toFixed(2)} />,
        <circle key="lhub" data-ink="page" cx={lCx} cy={cy} r={2.1} />,
        hubSpokes(lCx, cy, rot, "lspokes"),
        <circle key="rreel" data-ink="off" cx={rCx} cy={cy} r={rOuter.toFixed(2)} />,
        <circle key="rhub" data-ink="page" cx={rCx} cy={cy} r={2.1} />,
        hubSpokes(rCx, cy, rot, "rspokes"),
      ];
    }

    case "nib": {
      const margin = END - 1;
      const nibLen = 7.4;
      const tipX = Math.min(margin, nibLen + fill * (margin - nibLen));
      const baseEnd = Math.min(tipX, base * margin);
      const tStart = baseEnd > 0.4 ? baseEnd + 0.8 : 0;
      const tEnd = Math.max(tStart, tipX - nibLen + 1.2);
      const mid = (tStart + tEnd) / 2;
      const nx = fill > 0 ? tipX : nibLen;
      return [
        <line key="rule" data-stroke="off" x1={0} y1={8.2} x2={margin.toFixed(2)} y2={8.2} strokeWidth={1.05} strokeLinecap="round" />,
        baseEnd > 0.4 && <rect key="base" data-ink="base" x={0} y={6.8} width={baseEnd.toFixed(2)} height={2.8} rx={1.4} />,
        tEnd > tStart + 0.5 && fill > 0 && (
          <rect key="talkcore" data-ink="talk" x={tStart.toFixed(2)} y={7.2} width={(tEnd - tStart).toFixed(2)} height={2.0} rx={1} />
        ),
        tEnd > tStart + 0.5 && fill > 0 && (
          <path
            key="talkrib"
            data-ink="talk-shape"
            d={`M ${tStart.toFixed(2)} 7.0 Q ${mid.toFixed(2)} 5.2 ${tEnd.toFixed(2)} 6.8 L ${tEnd.toFixed(2)} 9.6 Q ${mid.toFixed(2)} 11.2 ${tStart.toFixed(2)} 9.4 Z`}
          />
        ),
        <g key="nib" transform={`translate(${(nx - nibLen).toFixed(2)}, 0)`}>
          <path data-ink={fill > 0 ? "talk-shape" : "end"} d="M 0.2 5.2 L 4.4 3.4 L 7.4 8.1 L 2.2 9.4 Z" />
          <circle data-ink="page" cx={3.3} cy={6.6} r={0.8} />
          <line data-stroke="page" x1={3.8} y1={6.9} x2={7.1} y2={8.0} strokeWidth={0.6} />
        </g>,
        endMark,
      ];
    }

    case "dominoes": {
      const count = 16;
      const step = (END - 4.5) / count;
      const lit = fill * count;
      const baseCount = base * count;
      return [
        <rect key="floor" data-ink="off" x={0.5} y={12.6} width={(END - 1.2).toFixed(2)} height={1} rx={0.5} />,
        ...Array.from({ length: count }, (_, i) => {
          const cx = 2.2 + i * step;
          const p = Math.min(1, Math.max(0, lit - i));
          const angle = p * 36;
          const ink = p > 0 ? (i + 0.5 <= baseCount ? "base" : "talk") : "off";
          return (
            <rect
              key={i}
              data-ink={ink}
              x={(cx - 1.1).toFixed(2)}
              y={2.2}
              width={2.2}
              height={10.2}
              rx={0.8}
              transform={`rotate(${angle.toFixed(1)} ${cx.toFixed(2)} 12.4)`}
            />
          );
        }),
        endMark,
      ];
    }

    case "stitches": {
      const knotSpace = kept > 0 ? kept * 4.2 + 2 : 0;
      const startX = knotSpace + 2;
      const usable = END - 2.4 - startX;
      const holes = Math.max(5, Math.round(usable / 7.5));
      const step = usable / (holes - 1);
      const xs = Array.from({ length: holes }, (_, i) => startX + i * step);
      const segs = holes - 1;
      const lit = fill * segs;
      const baseSegs = base * segs;
      return [
        ...Array.from({ length: kept }, (_, i) => {
          const kx = 1.6 + i * 4.2;
          return (
            <g key={`fold${i}`} data-fold="">
              <line data-stroke="base" x1={kx} y1={1.6} x2={kx} y2={12.4} strokeWidth={1.25} strokeLinecap="round" />
              <circle data-ink={i % 2 ? "shade" : "base"} cx={kx} cy={7} r={1.65} />
            </g>
          );
        }),
        <line key="spine" data-stroke="off" x1={startX.toFixed(2)} y1={7} x2={(startX + usable).toFixed(2)} y2={7} strokeWidth={0.95} />,
        ...xs.map((x, i) => <circle key={`h${i}`} data-ink="off" cx={x.toFixed(2)} cy={i % 2 ? 9.6 : 4.4} r={1.3} />),
        ...Array.from({ length: segs }, (_, i) => {
          const a = Math.min(1, Math.max(0, lit - i));
          if (a <= 0) return null;
          const x1 = xs[i];
          const y1 = i % 2 ? 9.6 : 4.4;
          const x2 = xs[i + 1];
          const y2 = (i + 1) % 2 ? 9.6 : 4.4;
          return (
            <line
              key={`s${i}`}
              data-stroke={i + 0.5 <= baseSegs ? "base" : "talk"}
              x1={x1.toFixed(2)}
              y1={y1}
              x2={(x1 + (x2 - x1) * a).toFixed(2)}
              y2={(y1 + (y2 - y1) * a).toFixed(2)}
              strokeWidth={1.85}
              strokeLinecap="round"
            />
          );
        }),
        ...xs.map((x, i) => {
          if (fill <= 0 || i > Math.floor(lit + 0.001)) return null;
          return <circle key={`l${i}`} data-ink={i <= baseSegs ? "base" : "talk"} cx={x.toFixed(2)} cy={i % 2 ? 9.6 : 4.4} r={1.45} />;
        }),
        endMark,
      ];
    }

    case "spring": {
      const minSpring = 14;
      const leftWall = 2;
      const usable = END - leftWall - minSpring;
      const pX = leftWall + fill * usable;
      const bX = Math.min(pX, leftWall + base * usable);
      const tStart = bX > leftWall + 0.3 ? bX + 0.8 : leftWall;
      const tWidth = Math.max(0, pX - tStart - 1.2);
      const d = coilPath(pX + 1.5, END - 0.6, 8, 2.3, 11.7);
      return [
        <rect key="wall" data-ink="end" x={0.4} y={1.4} width={1.6} height={11.2} rx={0.7} />,
        bX > leftWall + 0.3 && <rect key="base" data-ink="base" x={leftWall} y={5.1} width={(bX - leftWall).toFixed(2)} height={3.8} rx={1.2} />,
        tWidth > 0 && <rect key="talk" data-ink="talk" x={tStart.toFixed(2)} y={4.2} width={tWidth.toFixed(2)} height={5.6} rx={1.5} />,
        <rect key="piston" data-ink={fill > 0 ? "talk" : "end"} x={(pX - 1.2).toFixed(2)} y={2} width={2.4} height={10} rx={1} />,
        d && <path key="coil" data-stroke={fill > 0.82 ? "end" : "off"} d={d} strokeWidth={1.35} strokeLinejoin="round" strokeLinecap="round" />,
        endMark,
      ];
    }

    case "spirit-level": {
      const u = END - 1.4;
      const bubW = 11;
      const bx = 2 + fill * (u - 4 - bubW);
      const trailW = Math.max(0, bx + bubW / 2 - 2);
      const baseW = base * (u - 4.4);
      return [
        <rect key="vial" data-ink="off" x={0.6} y={2.4} width={(u - 1.2).toFixed(2)} height={9.2} rx={4.6} opacity={0.55} />,
        <rect key="rim" data-stroke="end" x={0.6} y={2.4} width={(u - 1.2).toFixed(2)} height={9.2} rx={4.6} strokeWidth={1} />,
        ...[0.25, 0.5, 0.75].map((t) => (
          <line key={t} data-stroke="end" x1={(t * u).toFixed(2)} y1={2.4} x2={(t * u).toFixed(2)} y2={11.6} strokeWidth={0.8} opacity={0.55} />
        )),
        trailW > 0 && fill > 0 && <rect key="trail" data-ink="talk" x={2} y={4.6} width={trailW.toFixed(2)} height={4.8} rx={2.4} opacity={0.22} />,
        baseW > 0 && <rect key="base" data-ink="base" x={2.2} y={5.6} width={baseW.toFixed(2)} height={2.8} rx={1.4} opacity={0.65} />,
        <rect key="bub" data-ink={fill > 0 ? "talk" : "end"} x={bx.toFixed(2)} y={3.8} width={bubW} height={6.4} rx={3.2} />,
        <rect key="glint" data-ink="page" x={(bx + 2.2).toFixed(2)} y={5} width={4.2} height={1.3} rx={0.65} opacity={0.65} />,
        endMark,
      ];
    }

    case "smoked-glass": {
      const pillSpace = kept > 0 ? kept * 3.2 + 1.6 : 0;
      const sX = pillSpace + 0.6;
      const cW = W - 0.8 - sX;
      const innerX = sX + 0.7;
      const innerW = cW - 1.4;
      const fW = fill * innerW;
      const basePct = Math.round((base / Math.max(0.01, fill)) * 100);
      const fx = innerX + fW;
      const bloomW = Math.min(7.5, fW);
      const glow = fill > 0.8 ? (fill - 0.8) / 0.2 : 0;
      const idClip = `sg-clip-${uid}`;
      const idCav = `sg-cav-${uid}`;
      const idRim = `sg-rim-${uid}`;
      const idWash = `sg-wash-${uid}`;
      const idCyl = `sg-cyl-${uid}`;
      const idBloom = `sg-bloom-${uid}`;
      const idTab = `sg-tab-${uid}`;
      return [
        <defs key="defs">
          <clipPath id={idClip}>
            <rect x={innerX.toFixed(2)} y={1.7} width={innerW.toFixed(2)} height={10.6} rx={5.3} />
          </clipPath>
          <linearGradient id={idCav} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--border)" stopOpacity={0.55} />
            <stop offset="48%" stopColor="var(--surface)" stopOpacity={0.18} />
            <stop offset="100%" stopColor="var(--surface)" stopOpacity={0.45} />
          </linearGradient>
          <linearGradient id={idRim} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--surface)" stopOpacity={0.92} />
            <stop offset="48%" stopColor="var(--border)" stopOpacity={0.85} />
            <stop offset="100%" stopColor="var(--net)" stopOpacity={0.34} />
          </linearGradient>
          <linearGradient id={idWash} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--muted)" stopOpacity={0.78} />
            <stop offset={`${Math.max(0, basePct - 4)}%`} stopColor="var(--muted)" stopOpacity={0.74} />
            <stop offset={`${Math.min(100, basePct + 6)}%`} stopColor="var(--net)" stopOpacity={0.88} />
            <stop offset="72%" stopColor="var(--net)" stopOpacity={0.84} />
            <stop offset="100%" stopColor="var(--net)" stopOpacity={0.98} />
          </linearGradient>
          <linearGradient id={idCyl} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={0.46} />
            <stop offset="30%" stopColor="#ffffff" stopOpacity={0.05} />
            <stop offset="72%" stopColor="#000000" stopOpacity={0.14} />
            <stop offset="100%" stopColor="var(--surface)" stopOpacity={0.28} />
          </linearGradient>
          <linearGradient id={idBloom} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--net)" stopOpacity={0} />
            <stop offset="100%" stopColor="#ffffff" stopOpacity={0.62} />
          </linearGradient>
          <linearGradient id={idTab} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--muted)" stopOpacity={0.85} />
            <stop offset="55%" stopColor="var(--muted)" stopOpacity={0.6} />
            <stop offset="100%" stopColor="var(--net)" stopOpacity={0.55} />
          </linearGradient>
        </defs>,
        ...Array.from({ length: kept }, (_, i) => {
          const px = 0.6 + i * 3.2;
          return (
            <g key={`fold${i}`} data-fold="">
              <rect x={px.toFixed(2)} y={2} width={2.2} height={10} rx={1.1} fill={`url(#${idTab})`} stroke={`url(#${idRim})`} strokeWidth={0.65} />
              <line x1={(px + 0.7).toFixed(2)} y1={3.2} x2={(px + 0.7).toFixed(2)} y2={5.4} stroke="#ffffff" strokeOpacity={0.72} strokeWidth={0.55} strokeLinecap="round" />
            </g>
          );
        }),
        <rect key="shell" x={sX.toFixed(2)} y={1.1} width={cW.toFixed(2)} height={11.8} rx={5.9} fill={`url(#${idCav})`} stroke={`url(#${idRim})`} strokeWidth={0.95} />,
        <g key="chamber" clipPath={`url(#${idClip})`}>
          {fW > 0.4 && (
            <>
              <rect data-ink="talk" x={innerX.toFixed(2)} y={1.7} width={fW.toFixed(2)} height={10.6} style={{ fill: `url(#${idWash})` }} />
              <rect x={innerX.toFixed(2)} y={1.7} width={fW.toFixed(2)} height={10.6} fill={`url(#${idCyl})`} />
              <rect x={(fx - bloomW).toFixed(2)} y={1.7} width={bloomW.toFixed(2)} height={10.6} fill={`url(#${idBloom})`} />
              <line x1={(fx - 0.45).toFixed(2)} y1={2} x2={(fx - 0.45).toFixed(2)} y2={12} stroke="#ffffff" strokeOpacity={0.9} strokeWidth={0.95} strokeLinecap="round" />
            </>
          )}
          {glow > 0 && (
            <circle cx={(innerX + innerW - 1.5).toFixed(2)} cy={7} r={4.8} fill="var(--net)" fillOpacity={(glow * 0.42).toFixed(2)} />
          )}
        </g>,
        <line key="hi-top" x1={(sX + 5.2).toFixed(2)} y1={2} x2={(sX + cW - 5.2).toFixed(2)} y2={2} stroke="#ffffff" strokeOpacity={0.48} strokeWidth={0.65} strokeLinecap="round" />,
        <line key="hi-bot" x1={(sX + 6.5).toFixed(2)} y1={12} x2={(sX + cW - 6.5).toFixed(2)} y2={12} stroke="var(--net)" strokeOpacity={0.28} strokeWidth={0.55} strokeLinecap="round" />,
      ];
    }
  }
}
