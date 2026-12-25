import { Check, type LucideIcon, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SelectedState } from './selection.ts';

interface RowTileProps {
  readonly icon: LucideIcon;
  readonly state: SelectedState;
  // While any row is selected, every tile shows itself as the box it is.
  readonly anySelected: boolean;
}

// The row's kind, and its check box, which takes the kind's place under the pointer (`styles.css`):
// the row's `aria-selected` says the state, not the tile.
export function RowTile({ icon: Icon, state, anySelected }: RowTileProps): ReactNode {
  return (
    <div data-tile={state} aria-hidden="true">
      {state === 'all' ? (
        <Check size={18} />
      ) : state === 'some' ? (
        <Minus size={18} />
      ) : (
        <>
          {!anySelected && <Icon size={18} />}
          <span data-box />
        </>
      )}
    </div>
  );
}
