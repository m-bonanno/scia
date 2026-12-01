import { Check, type LucideIcon, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';
import type { SelectedState } from './selection.ts';

interface RowTileProps {
  readonly icon: LucideIcon;
  readonly state: SelectedState;
  // While any row is selected, every tile shows itself as the box it is.
  readonly anySelected: boolean;
}

function EmptyBox({ className }: { readonly className?: string }): ReactNode {
  return (
    <span data-box className={cn('size-4 rounded border-2 border-muted-foreground', className)} />
  );
}

// The row's kind, and its check box: the row's `aria-selected` says the state, not the tile.
export function RowTile({ icon: Icon, state, anySelected }: RowTileProps): ReactNode {
  const on = state !== 'none';
  return (
    <div
      data-tile
      aria-hidden="true"
      className={cn(
        'group/tile flex size-9 shrink-0 items-center justify-center rounded-lg',
        on ? 'bg-accent text-accent-foreground' : 'bg-tonal text-muted-foreground',
      )}
    >
      {state === 'all' ? (
        <Check size={18} />
      ) : state === 'some' ? (
        <Minus size={18} />
      ) : anySelected ? (
        <EmptyBox />
      ) : (
        <>
          <Icon size={18} className="group-hover/tile:hidden" />
          <EmptyBox className="hidden group-hover/tile:block" />
        </>
      )}
    </div>
  );
}
