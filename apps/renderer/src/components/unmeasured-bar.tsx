import { LinearProgress } from '@viraui/react';
import { type ReactNode, useSyncExternalStore } from 'react';

interface UnmeasuredBarProps {
  readonly label: string;
  // While nothing runs it is an empty track.
  readonly moves?: boolean;
}

const LESS_MOTION = '(prefers-reduced-motion: reduce)';
const motionChanges = (listener: () => void) => {
  const asked = window.matchMedia(LESS_MOTION);
  asked.addEventListener('change', listener);
  return () => {
    asked.removeEventListener('change', listener);
  };
};
const lessMotion = () => window.matchMedia(LESS_MOTION).matches;

// Movement without a measure: how far it is nobody knows. Where less motion is asked ViraUI's part
// that moves stands still, and would read as a share done (#537): an empty track says nothing false.
export function UnmeasuredBar({ label, moves = true }: UnmeasuredBarProps): ReactNode {
  const still = useSyncExternalStore(motionChanges, lessMotion);
  return (
    <LinearProgress
      value={moves && !still ? null : 0}
      aria-label={label}
      // Neither the words Base UI would add, "indeterminate progress", nor a measure nobody took.
      aria-valuetext={undefined}
      aria-valuenow={undefined}
    />
  );
}
