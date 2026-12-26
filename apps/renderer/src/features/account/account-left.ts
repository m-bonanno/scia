import { type HostLimit, HostLimitUnit, type IntegrationAccount } from '@scia/contracts';
import { formatBytes, formatCount, formatDate } from '@/lib/format.ts';

export function premiumLine({ premium, premiumUntil }: IntegrationAccount): string {
  if (!premium) return 'Not premium';
  return premiumUntil === null ? 'Premium' : `Premium until ${formatDate(premiumUntil)}`;
}

export function limitLine({ unit, left, most }: HostLimit): string {
  if (left === 0) return 'used up';
  const amount = unit === HostLimitUnit.Bytes ? formatBytes : formatCount;
  const said = most === null ? amount(left) : `${amount(left)} of ${amount(most)}`;
  if (unit === HostLimitUnit.Bytes) return said;
  return `${said} ${(most ?? left) === 1 ? 'download' : 'downloads'}`;
}

// Of a day's limit; one whose day's the service does not say may be near its end, and is not left
// for last.
function shareLeft({ left, most }: HostLimit): number {
  if (left === 0) return -1;
  return most === null ? 0 : left / most;
}

// The nearest its end first: of a service's many hosts, those a person uses.
export function nearestItsEndFirst(limits: readonly HostLimit[]): HostLimit[] {
  return [...limits].sort((a, b) => shareLeft(a) - shareLeft(b));
}
