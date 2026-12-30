import type { UpdateState } from '@scia/contracts/bridge';

// What main says of the update in a Scia that updates itself: nothing found, but for what a spec says.
export const updateState = (state: Partial<UpdateState> = {}): UpdateState => ({
  selfUpdating: true,
  offered: null,
  notInstalled: null,
  coming: null,
  ...state,
});
