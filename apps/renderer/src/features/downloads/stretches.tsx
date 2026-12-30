import { Bar } from '@viraui/charts';
import type { ReactNode } from 'react';

export interface Stretch {
  readonly id: string;
  // Where it starts and how much of the line it fills, from 0 to 1.
  readonly start: number;
  readonly width: number;
  readonly fill: string;
}

interface StretchesProps {
  readonly stretches: readonly Stretch[];
  // How far the whole is, from 0 to 1: left out while nobody can say it.
  readonly done?: number;
}

const GROWS = { transition: 'width var(--duration-normal) linear' };

const percent = (share: number) => `${String(share * 100)}%`;

// A line that several fill at once, each its own stretch of it.
export function Stretches({ stretches, done }: StretchesProps): ReactNode {
  return (
    <svg
      className="stretches"
      role="progressbar"
      // Two stretches that meet between two pixels would show the track as a line between them.
      shapeRendering="crispEdges"
      aria-label="Progress"
      {...(done !== undefined && {
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.floor(done * 100),
      })}
    >
      <Bar width="100%" height="100%" fill="var(--tonal)" />
      {stretches.map(({ id, start, width, fill }) => (
        <Bar
          key={id}
          x={percent(start)}
          width={percent(width)}
          height="100%"
          fill={fill}
          style={GROWS}
        />
      ))}
    </svg>
  );
}
