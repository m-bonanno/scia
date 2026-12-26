import type { SavedLink } from '@scia/contracts';
import { addressOf } from '@/features/downloads/shown-name.ts';
import { formatBytes, formatDate, SEPARATOR } from '@/lib/format.ts';

export const nameOf = ({ name, link }: SavedLink): string => name ?? addressOf(link);

// What the page says of a saved link: its size when the service knows it, its site, and when it was
// saved. One in Scia's list says so in place of what the list says of it.
export function savedLinkLine({ link, size, savedAt }: SavedLink, listed: boolean): string {
  const site = new URL(link).hostname.replace(/^www\./, '');
  return [
    ...(listed ? ['In Scia’s list'] : size === null ? [] : [formatBytes(size)]),
    site,
    ...(savedAt === null ? [] : [`Saved ${formatDate(savedAt)}`]),
  ].join(SEPARATOR);
}
