import { type Magnet as MagnetEntry, SERVICE_NAME } from '@scia/contracts';
import { canRetryMagnet, MagnetStatus } from '@scia/core';
import { LinearProgress, Surface } from '@viraui/react';
import { Magnet, RotateCw, X } from 'lucide-react';
import { type ReactNode, useId, useRef } from 'react';
import { IconButton } from '@/components/icon-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { UnmeasuredBar } from '@/components/unmeasured-bar.tsx';
import { useArrival } from './arrival.ts';
import { magnetLine } from './magnet-line.ts';
import { RowBody } from './row-body.tsx';
import { cardLook, type RowPlace, rowAttributes } from './row-place.ts';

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
  const arrives = useArrival(place);
  const nameId = useId();
  const lineId = useId();
  const failed = magnet.status === MagnetStatus.Failed;
  const retryPress = useOnePress();
  const removePress = useOnePress();
  // Retry leaves the row under its own press: the focus goes to Remove, which stays.
  const remove = useRef<HTMLButtonElement>(null);
  const total = magnet.totalBytes ?? 0;
  return (
    <Surface
      {...rowAttributes(place, `${nameId} ${lineId}`)}
      {...cardLook(place.selected === 'all')}
      className={arrives ? 'arrives' : undefined}
    >
      <RowBody
        place={place}
        icon={Magnet}
        nameId={nameId}
        name={magnet.name}
        lineId={lineId}
        line={magnetLine(magnet)}
        failed={failed}
        wraps={failed}
        actions={
          <>
            {failed && canRetryMagnet(magnet.failure) && (
              <IconButton
                label="Retry"
                onKeyDown={retryPress.onKeyDown}
                onClick={(event) => {
                  if (retryPress.sawTheOneBefore(event)) return;
                  if (event.currentTarget === document.activeElement) remove.current?.focus();
                  actions.retry(id);
                }}
              >
                <RotateCw aria-hidden="true" />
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
              <X aria-hidden="true" />
            </IconButton>
          </>
        }
      >
        {!failed &&
          (total > 0 ? (
            <LinearProgress
              value={Math.floor((magnet.downloadedBytes / total) * 100)}
              aria-label={`Fetched by ${SERVICE}`}
              aria-valuetext={undefined}
            />
          ) : (
            <UnmeasuredBar label={`Fetched by ${SERVICE}`} />
          ))}
      </RowBody>
    </Surface>
  );
}
