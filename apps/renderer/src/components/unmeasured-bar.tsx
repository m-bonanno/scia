import { LinearProgress } from '@viraui/react';
import type { ReactNode } from 'react';

interface UnmeasuredBarProps {
  readonly label: string;
  // While nothing runs it is an empty track.
  readonly moves?: boolean;
}

// Movement without a measure: how far it is nobody knows. With reduced motion it is a dashed line
// (`vira-overrides.css`; #537).
export function UnmeasuredBar({ label, moves = true }: UnmeasuredBarProps): ReactNode {
  return (
    <LinearProgress
      value={null}
      aria-label={label}
      // Base UI would add words of its own, "indeterminate progress".
      aria-valuetext={undefined}
      className={moves ? undefined : 'bar-at-rest'}
    />
  );
}
