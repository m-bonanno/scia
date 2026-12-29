import { useState } from 'react';
import type { RowPlace } from './row-place.ts';

// Whether a row plays its arrival, settled as the row is first drawn: one that came later would play
// it on a row already there.
export function useArrival(place: RowPlace): boolean {
  const [arrives] = useState(place.arrives);
  return arrives;
}
