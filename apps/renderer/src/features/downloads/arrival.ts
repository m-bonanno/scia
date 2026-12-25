import { useState } from 'react';
import type { RowPlace } from './row-place.ts';

// The class of a row's arrival, settled as the row is first drawn: one that came later would play
// it on a row already there.
export function useArrival(place: RowPlace): string | undefined {
  const [arrives] = useState(place.arrives);
  return arrives ? 'animate-row-in' : undefined;
}
