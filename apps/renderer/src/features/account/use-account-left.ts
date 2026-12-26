import { IntegrationId, type IntegrationLeft } from '@scia/contracts';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { api } from '@/lib/api.ts';
import type { AccountRead } from './use-account-magnets.ts';

interface AccountLeft {
  // The last it said; null before the first.
  readonly left: IntegrationLeft | null;
  // It answered, or did not: nothing more is waited for.
  readonly settled: boolean;
}

// What the account has left: asked when the page opens and when Settings closes (`again`), not at
// every turn of the magnets — but for one that got no answer, asked again once they have theirs.
export function useAccountLeft(again: number, read: AccountRead): AccountLeft {
  const [{ left, settled }, setLeft] = useState<AccountLeft>({ left: null, settled: false });
  const asked = useRef(0);

  const ask = useEffectEvent(() => {
    asked.current += 1;
    const turn = asked.current;
    api.integrationLeft(IntegrationId.AllDebrid).then(
      (now) => {
        if (turn === asked.current) setLeft({ left: now, settled: true });
      },
      () => {
        // Said by the magnets' own ask, which goes to the same service.
        if (turn === asked.current) setLeft((before) => ({ ...before, settled: true }));
      },
    );
  });

  useEffect(() => {
    ask();
    return () => {
      asked.current += 1;
    };
  }, [again]);

  useEffect(() => {
    if (settled && left === null && read.magnets !== null && read.trouble === null) ask();
    // Each answer of the magnets is a new `read`.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a turn of its own at each read alone
  }, [read]);

  return { left, settled };
}
