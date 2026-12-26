import { MagnetFailure, MagnetStage, MagnetStatus } from '@scia/core';
import { z } from 'zod';

const byteCount = z.number().int().nonnegative();

// A magnet in the list (#137), or a .torrent file (#597), from the moment it is added to the moment its files are
// downloads: then it leaves the list, and its files are there instead. The magnet itself is in no
// answer: it names the person's torrent, and is theirs.
export const magnetSchema = z.object({
  id: z.string(),
  // The service's id of it, as its account lists it; none before the service took it.
  accountMagnet: z.number().int().positive().nullable(),
  // What the service calls it, or the name the magnet carries, or its hash.
  name: z.string(),
  status: z.enum(MagnetStatus),
  // What the service has of it, and how fast it fetches it; nothing before it says.
  totalBytes: byteCount.nullable(),
  downloadedBytes: byteCount,
  bytesPerSecond: byteCount,
  failure: z.enum(MagnetFailure).nullable(),
  createdAt: z.iso.datetime(),
});
export type Magnet = z.infer<typeof magnetSchema>;

// The most bytes of a .torrent file Scia takes (#597): one of a hundred thousand files has fewer.
export const TORRENT_MOST_BYTES = 10 * 1024 * 1024;

// A magnet of the connected service's account, as the service lists it (#138): also one added on
// its site or by another application. Its id is the service's.
export const accountMagnetSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  stage: z.enum(MagnetStage),
  // What the service has of it, and how fast it fetches it; no size before it has read it.
  totalBytes: byteCount.nullable(),
  downloadedBytes: byteCount,
  bytesPerSecond: byteCount,
  // When it was added to the account, when the service says.
  addedAt: z.iso.datetime().nullable(),
});
export type AccountMagnet = z.infer<typeof accountMagnetSchema>;

// Magnets of the account to delete from it, or to start again (#594), or to take into Scia's list
// (#596), by the service's ids.
export const accountMagnetIdsSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1),
});

// Why it was not done for one of them.
export const AccountMagnetRefusal = {
  // It is no longer on the account.
  Gone: 'GONE',
  // The service is fetching it already, or has it: only a failed one is started again.
  NotFailed: 'NOT_FAILED',
  // The service is fetching it, or failed it: only a ready one is taken into Scia's list.
  NotReady: 'NOT_READY',
  // It is in Scia's list, whose row says what Scia does with it.
  InList: 'IN_LIST',
  // The service refused it another way, or stopped answering before it was asked of this one.
  NotDone: 'NOT_DONE',
} as const;
export type AccountMagnetRefusal = (typeof AccountMagnetRefusal)[keyof typeof AccountMagnetRefusal];

// What became of each one named, in the order they were: null, it was done.
export const accountMagnetActedSchema = z.object({
  id: z.number().int().positive(),
  refusal: z.enum(AccountMagnetRefusal).nullable(),
});
export type AccountMagnetActed = z.infer<typeof accountMagnetActedSchema>;
