import type { Magnet as MagnetEntry } from '@scia/contracts';
import { MagnetStatus } from '@scia/core';
import { Magnet, RotateCw, X } from 'lucide-react';
import { type ReactNode, useId, useRef } from 'react';
import { FOCUS_RING } from '@/components/button-styles.ts';
import { IconButton } from '@/components/icon-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { UnmeasuredBar } from '@/components/unmeasured-bar.tsx';
import { cn } from '@/lib/cn.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { useArrival } from './arrival.ts';
import { magnetLine } from './magnet-line.ts';
import { cardGround, type RowPlace, rowAttributes } from './row-place.ts';
import { RowTile } from './row-tile.tsx';

export interface MagnetActions {
  readonly retry: (id: string) => void;
  // Scia stops waiting for it; the service keeps it.
  readonly remove: (id: string) => void;
}

interface MagnetRowProps {
  readonly place: RowPlace;
  readonly magnet: MagnetEntry;
  readonly actions: MagnetActions;
}

const SERVICE = SERVICE_NAME.alldebrid;

// A magnet the service is fetching: one row until its files are downloads, then it leaves the
// list and they are there instead.
export function MagnetRow({ place, magnet, actions }: MagnetRowProps): ReactNode {
  const { id } = magnet;
  const arrival = useArrival(place);
  const nameId = useId();
  const lineId = useId();
  const failed = magnet.status === MagnetStatus.Failed;
  const retryPress = useOnePress();
  const removePress = useOnePress();
  // Retry leaves the row under its own press: the focus goes to Remove, which stays.
  const remove = useRef<HTMLButtonElement>(null);
  const total = magnet.totalBytes ?? 0;
  const line = magnetLine(magnet);
  return (
    <div
      {...rowAttributes(place, `${nameId} ${lineId}`)}
      className={cn(
        arrival,
        'rounded-xl px-4 py-3 transition-colors',
        cardGround(place.selected === 'all'),
        FOCUS_RING,
      )}
    >
      <div role="gridcell">
        <div className="flex items-center gap-3">
          <RowTile icon={Magnet} state={place.selected} anySelected={place.anySelected} />
          <div className="min-w-0 flex-1">
            <p
              id={nameId}
              className="truncate text-[0.9375rem] leading-snug font-medium"
              title={magnet.name}
            >
              {magnet.name}
            </p>
            <p
              id={lineId}
              className={cn(
                'text-sm tabular-nums',
                failed ? 'text-destructive' : 'truncate text-muted-foreground',
              )}
              title={failed ? undefined : line}
            >
              {line}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {failed && (
              <IconButton
                label="Retry"
                onKeyDown={retryPress.onKeyDown}
                onClick={(event) => {
                  if (retryPress.sawTheOneBefore(event)) return;
                  if (event.currentTarget === document.activeElement) remove.current?.focus();
                  actions.retry(id);
                }}
              >
                <RotateCw size={16} aria-hidden="true" />
              </IconButton>
            )}
            <IconButton
              ref={remove}
              label="Remove"
              onKeyDown={removePress.onKeyDown}
              onClick={(event) => {
                if (!removePress.sawTheOneBefore(event)) actions.remove(id);
              }}
            >
              <X size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
        {!failed && (
          <div className="mt-3">
            <div
              className="relative h-1 overflow-hidden rounded-full bg-tonal"
              role="progressbar"
              aria-label={`Fetched by ${SERVICE}`}
              aria-valuemin={0}
              aria-valuemax={100}
              {...(total > 0
                ? { 'aria-valuenow': Math.floor((magnet.downloadedBytes / total) * 100) }
                : {})}
            >
              {total > 0 ? (
                <div
                  className="absolute inset-y-0 left-0 bg-accent transition-[width] duration-300 ease-linear"
                  style={{ width: `${String((magnet.downloadedBytes / total) * 100)}%` }}
                />
              ) : (
                <UnmeasuredBar fill="bg-accent" />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
