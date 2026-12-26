import type { AccountMagnet, AccountMagnetActed } from '@scia/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api.ts';
import {
  type AccountTrouble,
  accountMagnetMessage,
  accountRefusalMessage,
  accountTrouble,
} from '@/lib/messages.ts';
import { type ActOn, NOT_ASKED } from './account-actions.ts';

// How often the page asks the service while it is shown: far below AllDebrid's limits.
export const ACCOUNT_POLL_MS = 5000;

export interface AccountRead {
  // Null before the first answer.
  readonly magnets: readonly AccountMagnet[] | null;
  // Why the last ask gave no list; null when it gave one.
  readonly trouble: AccountTrouble | null;
}

// The magnets something was asked of, each by the number of the last ask begun when its request
// settled: null while it is on its way. A read begun after it settled says what became of it.
type Busy = ReadonlyMap<number, number | null>;

interface AccountMagnets {
  readonly read: AccountRead;
  readonly busy: Busy;
  // Into Scia's list, off the account, and fetched by the service again.
  readonly take: ActOn<number>;
  readonly remove: ActOn<number>;
  readonly restart: ActOn<number>;
}

// The magnets of the connected AllDebrid account (#138), asked of the service only while the page
// that calls it is drawn and the window is visible. `again` changes when it should ask at once,
// also after a refusal: Settings closed.
export function useAccountMagnets(again: number): AccountMagnets {
  const [read, setRead] = useState<AccountRead>({ magnets: null, trouble: null });
  const [busy, setBusy] = useState<Busy>(new Map());
  const asks = useRef(0);
  // An ask on its way, across the asks of a Settings closed meanwhile: one at a time, and the
  // newer one waits for it.
  const asking = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  const askNow = useRef<() => void>(() => undefined);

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
        paused = false;
        setRead({ magnets, trouble: null });
        setBusy(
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
    askNow.current = () => {
      clearTimeout(timer);
      void turn(true);
    };
    void turn(true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [again]);

  // What was asked of magnets of the account: one refused is free again at once.
  const ask = useCallback(
    async (
      ids: readonly number[],
      request: (ids: readonly number[]) => Promise<AccountMagnetActed[]>,
    ) => {
      if (ids.length === 0) return NOT_ASKED;
      setBusy((before) => new Map([...before, ...ids.map((id) => [id, null] as const)]));
      const answer = await request(ids).catch((error: unknown) => accountMagnetMessage(error));
      const acted = typeof answer === 'string' ? [] : answer;
      const done = new Set(acted.filter(({ refusal }) => refusal === null).map(({ id }) => id));
      const settledAt = asks.current;
      setBusy((before) => {
        const now = new Map(before);
        for (const id of ids) {
          if (done.has(id)) now.set(id, settledAt);
          else now.delete(id);
        }
        return now;
      });
      const refusal = ids.length === 1 ? (acted[0]?.refusal ?? null) : null;
      return {
        done: done.size,
        refused: ids.length - done.size,
        why: typeof answer === 'string' ? answer : refusal && accountRefusalMessage(refusal),
      };
    },
    [],
  );
  const take = useCallback<ActOn<number>>(
    (ids) => ask(ids, (named) => api.takeAccountMagnets(named)),
    [ask],
  );
  // The account may be another whatever the answer, and also with none: it is read again at once.
  const change = useCallback<typeof ask>(
    async (ids, request) => {
      const outcome = await ask(ids, request);
      if (ids.length > 0) askNow.current();
      return outcome;
    },
    [ask],
  );
  const remove = useCallback<ActOn<number>>(
    (ids) => change(ids, (named) => api.deleteAccountMagnets(named)),
    [change],
  );
  const restart = useCallback<ActOn<number>>(
    (ids) => change(ids, (named) => api.restartAccountMagnets(named)),
    [change],
  );

  return { read, busy, take, remove, restart };
}
