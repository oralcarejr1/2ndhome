import { useMemo } from 'react';
import { sideGaps, type Issue } from '../lib/analysis';
import { useScene } from '../scene/sceneState';
import type { Project, Vec2, Version } from '../types';

export type ProjectPoint = (point: Vec2, y: number) => Vec2;

interface Props {
  project: Project;
  version: Version;
  issues: Map<string, Issue[]>;
  projectPoint: ProjectPoint;
}

const cm = (value: number) => Math.round(value * 10) / 10 + 'cm';

/** Render one pixel-sized overlay in either projection. Distances always come from the model in cm. */
export function SpatialGuides({ project, version, issues, projectPoint }: Props) {
  const move = useScene((s) => s.moveOrigin);
  const guides = useScene((s) => s.guides);
  const item = move && version.items.find((it) => it.id === move.id);
  const gaps = useMemo(() => move && item ? sideGaps(project, version, move.id, move.ids, true) : [],
    [project, version, move, item]);
  if (!guides.length && !item) return null;
  const nearest = (kind: 'wall' | 'item') => Math.min(...gaps.filter((g) => g.kind === kind).map((g) => g.dist));
  const wall = nearest('wall'), other = nearest('item');
  const distance = move && item ? Math.hypot(item.x - move.x, item.z - move.z) : 0;
  const problems = move?.ids.flatMap((id) => issues.get(id) ?? []);
  const warning = problems?.find((i) => !i.other && i.level === 'bad') ?? problems?.find((i) => i.level === 'bad');
  const repeated = guides.find((g) => g.kind === 'gap')?.distance;
  const origin = move && item ? projectPoint([move.x, move.z], item.y) : null;
  const target = item && projectPoint([item.x, item.z], item.y);
  const usedLabels: Vec2[] = [];
  const labels: JSX.Element[] = [];
  const segment = (a: Vec2, b: Vec2, kind: string, key: string, length?: number) => {
    const [x, y] = projectPoint(a, (item?.y ?? 0) + 1);
    const [x2, y2] = projectPoint(b, (item?.y ?? 0) + 1);
    const mx = (x + x2) / 2, my = (y + y2) / 2;
    const pixels = Math.hypot(x - x2, y - y2);
    if (pixels < 1 || !Number.isFinite(pixels)) return null;
    const showLabel = length != null && pixels > 42 && !usedLabels.some(([u, v]) => Math.abs(u - mx) < 56 && Math.abs(v - my) < 24);
    if (showLabel) {
      usedLabels.push([mx, my]);
      labels.push(
        <g key={key} className={'guide-line ' + kind} transform={`translate(${mx} ${my})`}>
          <rect x="-26" y="-10" width="52" height="20" rx="5" />
          <text textAnchor="middle" y="4">{cm(length)}</text>
        </g>,
      );
    }
    return (
      <g key={key} className={'guide-line ' + kind}>
        <line x1={x} y1={y} x2={x2} y2={y2} />
        <circle cx={x} cy={y} r="2.5" />
        <circle cx={x2} cy={y2} r="2.5" />
      </g>
    );
  };
  return <div className="spatial-guides" aria-hidden="true">
    <svg width="100%" height="100%">
      {origin && target && distance > 1 && <g className="guide-line path">
        <line x1={origin[0]} y1={origin[1]} x2={target[0]} y2={target[1]} />
        <circle cx={origin[0]} cy={origin[1]} r="4" />
      </g>}
      {guides.map((g, i) => segment(g.a, g.b, g.kind ?? 'align', (g.kind ?? 'align') + i, g.distance))}
      {gaps.filter((g, i) => gaps.findIndex((t) => t.side === g.side) === i).map((g) =>
        segment(g.from, g.to, 'distance ' + g.kind, g.side, g.dist))}
      {labels}
    </svg>
    {item && <div className="motion-readout">
      <span>이동 <b>{cm(distance)}</b></span>
      {Number.isFinite(wall) && <span>벽 <b>{cm(wall)}</b></span>}
      {Number.isFinite(other) && <span>가구 <b>{cm(other)}</b></span>}
      {repeated != null && <span className="equal-gap">같은 간격 <b>{cm(repeated)}</b></span>}
      {warning && <span className="motion-warning">{warning.msg}</span>}
    </div>}
  </div>;
}
