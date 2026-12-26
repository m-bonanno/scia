import { IntegrationId, type IntegrationLeft } from '@scia/contracts';
import { api } from '@/lib/api.ts';
import type { AccountRead } from './use-account-magnets.ts';
import { RETRY_MS, useAsked } from './use-asked.ts';

// How long an answer stands: the limits move as a person downloads, and start again each day.
export const LEFT_STANDS_MS = 5 * 60_000;

interface AccountLeft {
  // The last the service said; null before the first.
  readonly left: IntegrationLeft | null;
  readonly asking: boolean;
}

// What the account has left. Limits the service did not say are not gone: those it said before stay.
async function askWhatIsLeft(before: IntegrationLeft | null) {
  const now = await api.integrationLeft(IntegrationId.AllDebrid);
  return {
    value: { ...now, limits: now.limits ?? before?.limits ?? null },
    standsMs: now.limits === null ? RETRY_MS : LEFT_STANDS_MS,
  };
}

export function useAccountLeft(again: number, read: AccountRead): AccountLeft {
  const { answer, asking } = useAsked(askWhatIsLeft, again, read);
  return { left: answer, asking };
}
