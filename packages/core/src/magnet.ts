import { sanitizeFolderName } from './file-name.ts';
import { ServiceFailure, UnlockFailure } from './service.ts';

// Where the service is with a magnet of its account: fetching it, ready, or failed (#138).
export const MagnetStage = { Fetching: 'fetching', Ready: 'ready', Failed: 'failed' } as const;
export type MagnetStage = (typeof MagnetStage)[keyof typeof MagnetStage];

// Where a magnet is, from the moment it is pasted to the moment its files are downloads (#137).
export const MagnetStatus = {
  // Not yet given to the service, or being given.
  Sending: 'sending',
  // The service has it, and is fetching it.
  Fetching: 'fetching',
  Failed: 'failed',
} as const;
export type MagnetStatus = (typeof MagnetStatus)[keyof typeof MagnetStatus];

// Why a magnet gave no files. The person reads the text the renderer maps the code to.
export const MagnetFailure = {
  // The service does not take it as a magnet.
  Invalid: 'MAGNET_INVALID',
  // The account has as many magnets as the service allows, active or kept.
  Limit: 'MAGNET_LIMIT',
  // Larger than the service takes.
  TooLarge: 'MAGNET_TOO_LARGE',
  // The service could not fetch it: no peer, too slow, an error of its own, or it is gone.
  Failed: 'MAGNET_FAILED',
  // The service listed its files in a way Scia does not take: too many, too deep, or not links.
  // Asking again would bring the same list.
  Unreadable: 'MAGNET_UNREADABLE',
  // The .torrent file it was added by is no longer where Scia kept it (#597).
  TorrentLost: 'TORRENT_LOST',
  // A key it refuses, a network it does not serve, an account that is not premium, no service
  // connected, a service that cannot be asked.
  ...ServiceFailure,
  NotPremium: UnlockFailure.NotPremium,
  NeedsService: UnlockFailure.NeedsService,
} as const;
export type MagnetFailure = (typeof MagnetFailure)[keyof typeof MagnetFailure];

// What the same magnet meets again however often it is sent (#913). Not a .torrent file that could
// not be read: another program may have held it for a moment.
const FOR_GOOD: ReadonlySet<MagnetFailure> = new Set([
  MagnetFailure.Invalid,
  MagnetFailure.TooLarge,
  MagnetFailure.Unreadable,
]);

export function canRetryMagnet(failure: MagnetFailure | null): boolean {
  return failure === null || !FOR_GOOD.has(failure);
}

// BEP 9: a magnet writes the 160 bits of its hash as 40 hex digits, or as 32 letters of base32.
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const IN_BASE32 = /^[a-z2-7]{32}$/;

// The torrent a magnet names, however it was written: the same hash is the same magnet.
export function hashOfMagnet(magnet: string): string {
  const hash = /xt=urn:btih:([0-9a-z]+)/i.exec(magnet)?.[1]?.toLowerCase();
  if (hash === undefined) return magnet;
  if (!IN_BASE32.test(hash)) return hash;
  let bits = 0n;
  for (const letter of hash) bits = bits * 32n + BigInt(BASE32.indexOf(letter));
  return bits.toString(16).padStart(40, '0');
}

// AllDebrid's tree starts with the torrent's own folder for some magnets and not for others (#615).
// With every file under it, that folder is the magnet's, not one more inside it.
export function isUnderMagnetFolder(
  magnetName: string,
  foldersOfFiles: readonly (readonly string[])[],
): boolean {
  const own = sanitizeFolderName(magnetName);
  return foldersOfFiles.every(
    ([first]) => first !== undefined && sanitizeFolderName(first) === own,
  );
}

// The folders a magnet's file lands in, under the download folder: the magnet's own, then the
// ones the magnet puts it in — each a name from a host, made safe for the disk, so that none climbs
// out of the magnet's folder or names a device.
export function magnetFolders(magnetName: string, folders: readonly string[]): string[] {
  return [magnetName, ...folders].map((name) => sanitizeFolderName(name));
}
