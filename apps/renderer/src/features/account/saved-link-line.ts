import { SEPARATOR } from '@scia/contracts/locale';
import type { SavedLink } from '@scia/contracts';
import { addressOf, siteOf } from '@/features/downloads/shown-name.ts';
import { formatBytes, formatDate } from '@/lib/format.ts';

export const nameOf = ({ name, link }: SavedLink): string => name ?? addressOf(link);

// What the page says of a saved link: its size when the service knows it, its site, and when it was
// saved. One in Scia's list says so in place of what the list says of it.
export function savedLinkLine({ link, size, savedAt }: SavedLink, listed: boolean): string {
  return [
    ...(listed ? ['In Scia’s list'] : size === null ? [] : [formatBytes(size)]),
    siteOf(link),
    ...(savedAt === null ? [] : [`Saved ${formatDate(savedAt)}`]),
  ].join(SEPARATOR);
}
