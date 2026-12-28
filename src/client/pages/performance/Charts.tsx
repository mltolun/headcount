import { Gauge } from 'lucide-react';
import type { DayPoint } from '@shared/types';
import { EmptyState } from '../../components/ui';

function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function RunBars({ trend }: { trend: DayPoint[] }) {
  const max = Math.max(1, ...trend.map((d) => d.runs));
  const labelEvery = Math.max(1, Math.ceil(trend.length / 7));
  if (trend.every((d) => d.runs === 0)) {
    return (
      <div style={{ padding: '18px 0 8px' }}>
        <EmptyState icon={<Gauge size={22} />} title="No runs in this range">
          Run an agent, or show more days.
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="bar-chart" role="img" aria-label="Stacked bar chart of runs per day">
      {trend.map((d, i) => {
        const stopped = d.failed + d.rejected;
        const completedH = d.completed ? Math.max(2, (d.completed / max) * 136) : 0;
        const stoppedH = stopped ? Math.max(2, (stopped / max) * 136) : 0;
        const empty = d.runs === 0;
        return (
          <div
            className="bar-col"
            key={d.date}
            title={`${d.date}: ${d.runs} run${d.runs === 1 ? '' : 's'}, ${d.completed} completed, ${stopped} rejected or failed`}
          >
            <div className="bar-stack">
              {empty ? (
                <div className="bar dim" style={{ height: 2 }} />
              ) : (
                <>
                  {d.completed > 0 && <div className="bar" style={{ height: completedH }} />}
                  {stopped > 0 && <div className="bar stop" style={{ height: stoppedH }} />}
                </>
              )}
            </div>
            <span
              className="bar-x"
              style={{ visibility: i % labelEvery === 0 || i === trend.length - 1 ? 'visible' : 'hidden' }}
            >
              {dayLabel(d.date)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function QualityLine({ trend }: { trend: DayPoint[] }) {
  const W = 600;
  const H = 184;
  const padL = 26;
  const padR = 12;
  const top = 10;
  const bottom = 26;
  const innerW = W - padL - padR;
  const innerH = H - top - bottom;
  const x = (i: number) => padL + (trend.length <= 1 ? innerW / 2 : (i * innerW) / (trend.length - 1));
  const y = (score: number) => top + (1 - (score - 1) / 4) * innerH;
  const points = trend.map((d, i) => ({ i, d, cx: x(i), cy: d.avg_quality === null ? null : y(d.avg_quality) }));
  const valid = points.filter((p): p is typeof p & { cy: number } => p.cy !== null);
  const segments: string[] = [];
  let current: string[] = [];
  for (const p of points) {
    if (p.cy === null) {
      if (current.length > 1) segments.push(current.join(' '));
      current = [];
    } else {
      current.push(`${p.cx.toFixed(1)},${p.cy.toFixed(1)}`);
    }
  }
  if (current.length > 1) segments.push(current.join(' '));

  const labelIdx = new Set<number>([0, Math.floor((trend.length - 1) / 2), trend.length - 1]);
  const every = Math.max(1, Math.ceil(trend.length / 5));
  trend.forEach((_, i) => {
    if (i % every === 0 || i === trend.length - 1) labelIdx.add(i);
  });

  return (
    <div style={{ position: 'relative' }}>
      <svg
        className="line-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Line chart of average quality per day"
      >
        {[1, 3, 5].map((score) => (
          <g key={score}>
            <line
              x1={padL}
              x2={W - padR}
              y1={y(score)}
              y2={y(score)}
              stroke="#d9d1c1"
              strokeWidth="1"
              strokeDasharray={score === 3 ? '4 4' : undefined}
            />
            <text x={padL - 7} y={y(score) + 3.5} textAnchor="end" fontSize="9.5" fill="#7a7468" fontWeight="600">
              {score}
            </text>
          </g>
        ))}
        {segments.map((s, i) => (
          <polyline
            key={i}
            points={s}
            fill="none"
            stroke="#1b1a17"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {valid.map((p) => (
          <g key={p.d.date}>
            <circle cx={p.cx} cy={p.cy} r="4.2" fill="#ffd84d" stroke="#1b1a17" strokeWidth="1.8">
              <title>{`${p.d.date}: ${p.d.avg_quality?.toFixed(2)} / 5 from ${p.d.runs} run${p.d.runs === 1 ? '' : 's'}`}</title>
            </circle>
          </g>
        ))}
        {trend.map((d, i) =>
          labelIdx.has(i) ? (
            <text
              key={d.date}
              x={x(i)}
              y={H - 7}
              textAnchor={i === 0 ? 'start' : i === trend.length - 1 ? 'end' : 'middle'}
              fontSize="9.5"
              fill="#7a7468"
              fontWeight="600"
            >
              {dayLabel(d.date)}
            </text>
          ) : null,
        )}
      </svg>
      {valid.length === 0 && (
        <div
          className="muted"
          style={{ position: 'absolute', inset: '38px 20px auto', textAlign: 'center', fontSize: 12.5 }}
        >
          No ratings in this range yet. Open a finished run and give it a score.
        </div>
      )}
      {valid.length > 0 && (
        <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
          Latest: {valid[valid.length - 1]!.d.avg_quality?.toFixed(1)} / 5 on{' '}
          {dayLabel(valid[valid.length - 1]!.d.date)}
        </div>
      )}
    </div>
  );
}
