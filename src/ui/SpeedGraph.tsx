import { useEffect, useRef, useState } from "react";
import type { Corner, RacingLine, SpeedProfile } from "../optimizer";
import { PHASE_COLORS } from "../render/trackRenderer";

interface SpeedGraphProps {
  line: RacingLine;
  profile: SpeedProfile;
  driven: SpeedProfile | null;
  corners: Corner[];
  hoverIdx: number | null;
  onHover: (idx: number | null) => void;
}

const PAD = { l: 46, r: 14, t: 16, b: 24 };
const H = 168;
const kmh = (ms: number) => ms * 3.6;

/** Speed vs. distance trace, phase-colored, synced with the track map. */
export function SpeedGraph({ line, profile, driven, corners, hoverIdx, onHover }: SpeedGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const n = line.s.length;
  const vTop = Math.max(...profile.v, ...(driven?.v ?? [0]));
  const yMax = Math.ceil((kmh(vTop) + 5) / 20) * 20;
  const plotW = width - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const xAt = (s: number) => PAD.l + (s / line.length) * plotW;
  const yAt = (vMs: number) => PAD.t + (1 - kmh(vMs) / yMax) * plotH;

  const phasePaths: { color: string; d: string }[] = [];
  {
    let runStart = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || profile.phase[i] !== profile.phase[runStart]) {
        let d = `M ${xAt(line.s[runStart]).toFixed(1)} ${yAt(profile.v[runStart]).toFixed(1)}`;
        for (let j = runStart + 1; j <= Math.min(i, n - 1); j++) {
          d += ` L ${xAt(line.s[j]).toFixed(1)} ${yAt(profile.v[j]).toFixed(1)}`;
        }
        if (i === n) d += ` L ${xAt(line.length).toFixed(1)} ${yAt(profile.v[0]).toFixed(1)}`;
        phasePaths.push({ color: PHASE_COLORS[profile.phase[runStart]], d });
        runStart = i;
      }
    }
  }

  let drivenPath = "";
  if (driven) {
    drivenPath = `M ${xAt(line.s[0]).toFixed(1)} ${yAt(driven.v[0]).toFixed(1)}`;
    for (let i = 1; i < n; i++) {
      drivenPath += ` L ${xAt(line.s[i]).toFixed(1)} ${yAt(driven.v[i]).toFixed(1)}`;
    }
    drivenPath += ` L ${xAt(line.length).toFixed(1)} ${yAt(driven.v[0]).toFixed(1)}`;
  }

  const gridLines: number[] = [];
  for (let v = 20; v <= yMax; v += 20) gridLines.push(v);

  const handleMove = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    const s = Math.max(0, Math.min(0.9999, frac)) * line.length;
    // uniform spacing → direct index estimate
    const idx = Math.min(n - 1, Math.round((s / line.length) * n) % n);
    onHover(idx);
  };

  return (
    <div className="speed-graph" ref={containerRef}>
      <svg width={width} height={H} role="img" aria-label="Speed vs distance">
        {gridLines.map((v) => (
          <g key={v}>
            <line
              x1={PAD.l}
              x2={width - PAD.r}
              y1={PAD.t + (1 - v / yMax) * plotH}
              y2={PAD.t + (1 - v / yMax) * plotH}
              stroke="#262b33"
            />
            <text x={PAD.l - 8} y={PAD.t + (1 - v / yMax) * plotH + 3.5} className="axis-label" textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        <text x={12} y={PAD.t + 2} className="axis-label">
          km/h
        </text>

        {corners.map((c) => {
          const x1 = xAt(line.s[c.entry]);
          const wrapped = c.exit < c.entry; // corner straddles start/finish
          const x2 = wrapped ? width - PAD.r : xAt(line.s[c.exit]);
          return (
            <g key={c.number}>
              <rect x={x1} y={PAD.t} width={Math.max(2, x2 - x1)} height={plotH} fill="rgba(255,255,255,0.045)" />
              {wrapped && (
                <rect
                  x={PAD.l}
                  y={PAD.t}
                  width={Math.max(2, xAt(line.s[c.exit]) - PAD.l)}
                  height={plotH}
                  fill="rgba(255,255,255,0.045)"
                />
              )}
              <text x={xAt(line.s[c.apex])} y={PAD.t - 4} className="axis-label" textAnchor="middle">
                T{c.number}
              </text>
            </g>
          );
        })}

        {driven && <path d={drivenPath} fill="none" stroke="#8b93a1" strokeWidth={1.5} strokeDasharray="5 4" />}
        {phasePaths.map((p, i) => (
          <path key={i} d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeLinejoin="round" />
        ))}

        {hoverIdx !== null && (
          <g>
            <line
              x1={xAt(line.s[hoverIdx])}
              x2={xAt(line.s[hoverIdx])}
              y1={PAD.t}
              y2={PAD.t + plotH}
              stroke="#ffffff"
              strokeOpacity={0.35}
            />
            <circle cx={xAt(line.s[hoverIdx])} cy={yAt(profile.v[hoverIdx])} r={3.5} fill="#ffffff" />
            {driven && (
              <circle cx={xAt(line.s[hoverIdx])} cy={yAt(driven.v[hoverIdx])} r={3} fill="#8b93a1" />
            )}
            <text
              x={Math.min(xAt(line.s[hoverIdx]) + 8, width - 150)}
              y={PAD.t + 12}
              className="hover-label"
            >
              {Math.round(line.s[hoverIdx])}m · {Math.round(kmh(profile.v[hoverIdx]))} km/h
              {driven ? ` (you ${Math.round(kmh(driven.v[hoverIdx]))})` : ""}
            </text>
          </g>
        )}

        <text x={width - PAD.r} y={H - 8} className="axis-label" textAnchor="end">
          {Math.round(line.length)} m
        </text>
        <rect
          x={PAD.l}
          y={PAD.t}
          width={plotW}
          height={plotH}
          fill="transparent"
          onMouseMove={handleMove}
          onMouseLeave={() => onHover(null)}
        />
      </svg>
    </div>
  );
}
