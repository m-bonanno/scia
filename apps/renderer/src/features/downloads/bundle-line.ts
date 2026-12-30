import { type Bundle, SERVICE_NAME } from '@scia/contracts';
import { SEPARATOR } from '@scia/contracts/locale';
import { BundleStatus } from '@scia/core';
import { formatBytes, formatCount } from '@/lib/format.ts';
import { bundleFailureMessage } from '@/lib/messages.ts';
import { countOf } from './selection-status.ts';

// The service links like this go through: there is one (#181).
const SERVICE = SERVICE_NAME.alldebrid;

// What the row says of a link that opens into several files: that the service is asked, what it
// listed and what it did not — files it cannot get, files past the most Scia lists — or why it
// listed nothing.
export function bundleLine(bundle: Bundle): string {
  if (bundle.status === BundleStatus.Failed) {
    return bundleFailureMessage(bundle.failure);
  }
  if (bundle.status === BundleStatus.Opening) return `Opening through ${SERVICE}…`;
  const total = bundle.files.reduce((sum, file) => sum + file.size, 0);
  return [
    countOf(bundle.files.length, 'file'),
    formatBytes(total),
    ...(bundle.unavailable > 0
      ? [`${formatCount(bundle.unavailable)} more ${SERVICE} cannot get`]
      : []),
    ...(bundle.leftOut > 0 ? [`${formatCount(bundle.leftOut)} more left out of the list`] : []),
  ].join(SEPARATOR);
}
