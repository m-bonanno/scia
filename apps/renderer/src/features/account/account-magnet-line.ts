import { type AccountMagnet, SERVICE_NAME } from '@scia/contracts';
import { SEPARATOR } from '@scia/contracts/locale';
import { MagnetStage } from '@scia/core';
import { formatBytes, formatPercent, formatSpeed } from '@/lib/format.ts';

// What the page says of a magnet of the account (#138): its group says where the service is with
// it, and the line the numbers.
export function accountMagnetLine(magnet: AccountMagnet): string {
  const { totalBytes, downloadedBytes } = magnet;
  if (magnet.stage === MagnetStage.Failed) return `${SERVICE_NAME.alldebrid} gave no files for it`;
  if (magnet.stage === MagnetStage.Ready) {
    return totalBytes === null ? 'Size not known' : formatBytes(totalBytes);
  }
  if (totalBytes === null) return 'Size not known yet';
  return [
    formatPercent(downloadedBytes, totalBytes),
    `${formatBytes(downloadedBytes)} of ${formatBytes(totalBytes)}`,
    formatSpeed(magnet.bytesPerSecond),
  ].join(SEPARATOR);
}
