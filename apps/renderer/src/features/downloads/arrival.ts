import { createContext, useContext, useState } from 'react';

// Whether the rows drawn now are shown again — another filter, search or kind — rather than new to
// the list (#537).
export const ShownAgain = createContext(false);

// The class of a row's arrival, settled as the row is first drawn: one that came later would play
// it on a row already there.
export function useArrival(): string | false {
  const shownAgain = useContext(ShownAgain);
  const [arrives] = useState(!shownAgain);
  return arrives && 'animate-row-in';
}
