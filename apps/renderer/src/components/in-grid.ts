import { createContext, useContext } from 'react';

// Inside a grid the arrows walk its controls, and Tab stops once: every control leaves the Tab
// order.
export const InGrid = createContext(false);

export function useGridTabIndex(): -1 | undefined {
  return useContext(InGrid) ? -1 : undefined;
}
