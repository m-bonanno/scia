import { IntegrationId, type IntegrationLeft } from '@scia/contracts';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { api } from '@/lib/api.ts';
import type { AccountRead } from './use-account-magnets.ts';

// How long an answer stands: the limits move as a person downloads, and start again each day.
export const LEFT_STANDS_MS = 5 * 60_000;
// How soon an ask that gave no answer, or no limits, is made again.
export const LEFT_RETRY_MS = 60_000;

interface AccountLeft {
  // The last the service said; null before the first.
  readonly left: IntegrationLeft | null;
  readonly asking: boolean;
}

// What the account has left, asked one at a time: when the page opens, when Settings closes
// (`again`), and with an answer of the magnets (`read`) once the last ask is old. So nothing is
// asked while the window is hidden, and a window shown the next day says that day's.
export function useAccountLeft(again: number, read: AccountRead): AccountLeft {
  const [left, setLeft] = useState<IntegrationLeft | null>(null);
  const [asking, setAsking] = useState(true);
  const onItsWay = useRef(false);
  const dueAt = useRef(-Infinity);

  const askWhenDue = useEffectEvent(() => {
    if (onItsWay.current || performance.now() < dueAt.current) return;
    onItsWay.current = true;
    dueAt.current = Infinity;
    setAsking(true);
    void api
      .integrationLeft(IntegrationId.AllDebrid)
      .then(
        (now) => {
          // Limits it did not say are not gone: those it said before stay.
          setLeft((before) => ({ ...now, limits: now.limits ?? before?.limits ?? null }));
          return now.limits === null ? LEFT_RETRY_MS : LEFT_STANDS_MS;
        },
        () => LEFT_RETRY_MS,
      )
      .then((standsMs) => {
        onItsWay.current = false;
        // Settings closed meanwhile: due at once, as it said.
        if (dueAt.current === Infinity) dueAt.current = performance.now() + standsMs;
        setAsking(false);
      });
  });

  useEffect(() => {
    dueAt.current = -Infinity;
    askWhenDue();
  }, [again]);

  useEffect(() => {
    askWhenDue();
  }, [read]);

  return { left, asking };
}
