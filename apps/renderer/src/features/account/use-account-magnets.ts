import type { AccountMagnet } from '@scia/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api.ts';
import { type AccountTrouble, accountMagnetMessage, accountTrouble } from '@/lib/messages.ts';

// How often the page asks the service while it is shown: far below AllDebrid's limits.
export const ACCOUNT_POLL_MS = 5000;

export interface AccountRead {
  // Null before the first answer.
  readonly magnets: readonly AccountMagnet[] | null;
  // Why the last ask gave no list; null when it gave one.
  readonly trouble: AccountTrouble | null;
}

// A press of Download, by the number of the last ask begun when its request settled: null while
// it is on its way. A read begun after it settled says what became of it.
type Taken = ReadonlyMap<number, number | null>;

interface AccountMagnets {
  readonly read: AccountRead;
  // The magnets pressed for the list and not known to be there yet.
  readonly taken: Taken;
  readonly take: (id: number) => void;
}

// The magnets of the connected AllDebrid account (#138), asked of the service only while the page
// that calls it is drawn and the window is visible. `again` changes when it should ask at once,
// also after a refusal: Settings closed.
export function useAccountMagnets(again: number, tell: (text: string) => void): AccountMagnets {
  const [read, setRead] = useState<AccountRead>({ magnets: null, trouble: null });
  const [taken, setTaken] = useState<Taken>(new Map());
  const asks = useRef(0);
  // An ask on its way, across the asks of a Settings closed meanwhile: one at a time, and the
  // newer one waits for it.
  const asking = useRef(false);
  const waiting = useRef<(() => void) | null>(null);

  useEffect(() => {
    let stopped = false;
    // Waiting for Settings: what asking again cannot mend, asked about again only when it closes.
    let paused = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let answeredAt = -Infinity;
    // Changed by the cleanup: an answer to this turn's ask that comes after it is not this
    // page's any more, and is neither drawn nor followed by another ask.
    const isStopped = () => stopped;
    const after = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void turn();
      }, delay);
    };
    // `first`: the ask of a page just opened or of Settings just closed, which waits for one on its
    // way; any other leaves it to the one on its way, which sets the next.
    const turn = async (first = false) => {
      // Hidden, it asks nothing until it is shown again.
      if (isStopped() || document.visibilityState !== 'visible') return;
      if (asking.current) {
        if (first) {
          waiting.current = () => {
            void turn();
          };
        }
        return;
      }
      asking.current = true;
      asks.current += 1;
      const ask = asks.current;
      try {
        const magnets = await api.accountMagnets();
        if (isStopped()) return;
        setRead({ magnets, trouble: null });
        setTaken(
          (before) =>
            new Map([...before].filter(([, settledAt]) => settledAt === null || settledAt >= ask)),
        );
      } catch (error) {
        if (isStopped()) return;
        const trouble = accountTrouble(error);
        paused = !trouble.heals;
        setRead((before) => ({ magnets: before.magnets, trouble }));
      } finally {
        asking.current = false;
        answeredAt = performance.now();
        const next = waiting.current;
        waiting.current = null;
        next?.();
      }
      if (!paused) after(ACCOUNT_POLL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        clearTimeout(timer);
        return;
      }
      // Shown again: at once when the last answer is a pace old, else when it will be.
      if (!paused) after(Math.max(0, answeredAt + ACCOUNT_POLL_MS - performance.now()));
    };
    void turn(true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [again]);

  const take = useCallback(
    (id: number) => {
      setTaken((before) => new Map(before).set(id, null));
      api
        .addAccountMagnet(id)
        .then(() => {
          setTaken((before) => new Map(before).set(id, asks.current));
        })
        .catch((error: unknown) => {
          setTaken((before) => {
            const left = new Map(before);
            left.delete(id);
            return left;
          });
          tell(accountMagnetMessage(error));
        });
    },
    [tell],
  );

  return { read, taken, take };
}
