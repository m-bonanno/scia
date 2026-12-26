import type { AccountMagnetRefusal } from '@scia/contracts';
import type { MagnetFailure } from '@scia/core';
import type { MagnetFile, MagnetState, Sent, SentMagnet } from './alldebrid.ts';

export type { MagnetFile, MagnetState, Sent, SentMagnet };

// The port a debrid service fetches magnets through (#137; docs/adr/0014). `Integrations` is its
// adapter, with the key of the service connected. Each rejects with a ServiceError —
// `SERVICE_NEEDED` when no service is connected; what the service says of one magnet is an answer.
export interface MagnetService {
  // A service is connected: what is sent goes somewhere. Asked before taking a copied magnet.
  hasService(): boolean;
  // The magnets for the service to fetch, each answered on its own.
  send(magnets: readonly string[], signal?: AbortSignal): Promise<SentMagnet[]>;
  // A .torrent file for the service to fetch, by its hash (#597): from there it is a magnet.
  sendTorrent(hash: string, bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Sent>;
  // Where every magnet of the account is, in one question.
  states(signal?: AbortSignal): Promise<MagnetState[]>;
  // The files of ready magnets, with their folders, in one question: each answered one is in the
  // map — its files, or why there are none.
  files(
    ids: readonly number[],
    signal?: AbortSignal,
  ): Promise<Map<number, MagnetFile[] | MagnetFailure>>;
  // Takes a magnet off the account, and starts a failed one again (#594); null once it is done.
  deleteMagnet(id: number): Promise<AccountMagnetRefusal | null>;
  restartMagnet(id: number): Promise<AccountMagnetRefusal | null>;
}
