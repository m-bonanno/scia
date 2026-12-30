import {
  hashOfMagnet,
  isServiceFailure,
  MagnetFailure,
  MagnetStatus,
  ServiceFailure,
  UnlockFailure,
} from '@scia/core';
import { describeFailure, type Logger } from './logger.ts';
import type { MagnetFile, MagnetService, Sent } from './magnet-service.ts';
import { ServiceError } from './service-error.ts';
import type { MagnetRecord } from './state-store.ts';

// How often the service is asked where the magnets are: one question for all of them. AllDebrid
// allows 12 a second; its own page of magnets asks every few seconds.
export const MAGNET_POLL_MS = 5000;

// How many times a .torrent file is sent to a service that answers, but not about it: a request
// larger than its front takes, a line too slow for one this large.
const TORRENT_ATTEMPTS = 3;

// How many turns in a row the service may answer oddly about a magnet, its files left out or its
// state unreadable: a minute at the pace above (#911). Past them, it would be asked for ever.
const ODD_ANSWERS_LIMIT = 12;

export interface MagnetWatchDeps {
  // Undefined: no service can fetch a magnet, and every one says so.
  readonly service: MagnetService | undefined;
  readonly logger: Logger;
  readonly pollMs?: number;
  // The manager's own list, read at every turn: a magnet removed meanwhile is nobody's.
  readonly records: () => readonly MagnetRecord[];
  readonly changed: () => void;
  // A magnet whose files are ready: the manager makes them downloads, and lets the magnet go.
  readonly ready: (record: MagnetRecord, files: readonly MagnetFile[]) => void;
  // A magnet the service gave the id of another of the list: the same torrent, let go.
  readonly same: (record: MagnetRecord) => void;
  // The bytes of a .torrent file of the list, by its hash (#597).
  readonly torrentOf: (hash: string) => Promise<Uint8Array<ArrayBuffer>>;
}

// What a failure of the service means for a magnet: a failure of its own, or undefined for a
// service that cannot be asked right now — asked again at the next turn.
function failureOf(error: unknown): MagnetFailure | undefined {
  if (!(error instanceof ServiceError)) return MagnetFailure.Unavailable;
  if (error.failure === ServiceFailure.Unavailable) return undefined;
  if (isServiceFailure(error.failure)) return error.failure;
  if (error.failure === UnlockFailure.NotPremium) return MagnetFailure.NotPremium;
  if (error.failure === UnlockFailure.NeedsService) return MagnetFailure.NeedsService;
  return MagnetFailure.Unavailable;
}

function isWaiting(record: MagnetRecord): boolean {
  return record.status === MagnetStatus.Sending || record.status === MagnetStatus.Fetching;
}

// The magnets the service is fetching, watched at one pace (#137; docs/adr/0014): sent when they
// are pasted, asked about all together while any waits, made downloads when ready. Nothing is
// asked while none waits, and nothing at all once closed.
export class MagnetWatch {
  readonly #deps: MagnetWatchDeps;
  // How fast the service fetches each, by Scia's id: of this run only.
  readonly #speeds = new Map<string, number>();
  // How many times each .torrent file was sent for nothing, by Scia's id.
  readonly #attempts = new Map<string, number>();
  // How many turns in a row the service answered oddly about each, and when the last one counted
  // came, by Scia's id.
  readonly #odd = new Map<string, { readonly times: number; readonly atMs: number }>();
  readonly #stop = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #turn: Promise<void> | undefined;
  #uploads: Promise<void> | undefined;
  // A magnet was pasted while a turn ran.
  #again = false;

  constructor(deps: MagnetWatchDeps) {
    this.#deps = deps;
  }

  get #paceMs(): number {
    return this.#deps.pollMs ?? MAGNET_POLL_MS;
  }

  bytesPerSecond(id: string): number {
    return this.#speeds.get(id) ?? 0;
  }

  forget(id: string): void {
    this.#speeds.delete(id);
    this.#attempts.delete(id);
    this.#odd.delete(id);
  }

  // A magnet waits: the next turn comes now, unless one is under way or coming.
  wake(): void {
    if (this.#stop.signal.aborted) return;
    // A paste during a turn goes out as soon as that turn ends, not a whole pace later.
    if (this.#turn !== undefined) {
      this.#again = true;
      return;
    }
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#run();
    }, 0);
    this.#timer.unref();
  }

  async close(): Promise<void> {
    this.#stop.abort();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    await this.#turn;
    await this.#uploads;
  }

  #run(): void {
    this.#timer = undefined;
    this.#turn = this.#once()
      .catch((error: unknown) => {
        if (this.#stop.signal.aborted) return;
        this.#deps.logger.warn('magnets_not_asked', { error: describeFailure(error) });
      })
      .finally(() => {
        this.#turn = undefined;
        const again = this.#again;
        this.#again = false;
        if (this.#stop.signal.aborted || !this.#deps.records().some(isWaiting)) return;
        this.#timer = setTimeout(
          () => {
            this.#run();
          },
          again ? 0 : this.#paceMs,
        );
        this.#timer.unref();
      });
  }

  #mine(record: MagnetRecord): boolean {
    return !this.#stop.signal.aborted && this.#deps.records().includes(record);
  }

  #fail(record: MagnetRecord, failure: MagnetFailure): void {
    record.status = MagnetStatus.Failed;
    record.failure = failure;
    this.forget(record.id);
  }

  // An answer Scia cannot use says nothing of the magnet: it waits on, as for a service that cannot
  // be asked, and fails once such answers go on.
  #answeredOddly(record: MagnetRecord): void {
    const now = performance.now();
    const last = this.#odd.get(record.id);
    // A turn that a paste started at once is no time gone by.
    if (last === undefined || now - last.atMs >= this.#paceMs) {
      const times = (last?.times ?? 0) + 1;
      if (times >= ODD_ANSWERS_LIMIT) {
        this.#fail(record, MagnetFailure.Unavailable);
        return;
      }
      this.#odd.set(record.id, { times, atMs: now });
    }
    this.#speeds.delete(record.id);
    record.failure = MagnetFailure.Unavailable;
  }

  async #once(): Promise<void> {
    const { service } = this.#deps;
    if (service === undefined) {
      const waiting = this.#deps.records().filter(isWaiting);
      for (const record of waiting) this.#fail(record, MagnetFailure.NeedsService);
      if (waiting.length > 0) this.#deps.changed();
      return;
    }
    await this.#recorded(() => this.#send(service));
    // Beside the turns: a large file on a slow line takes minutes, and no magnet waits for it.
    this.#uploads ??= this.#sendTorrents(service)
      .catch((error: unknown) => {
        if (this.#stop.signal.aborted) return;
        this.#deps.logger.warn('torrents_not_sent', { error: describeFailure(error) });
      })
      .finally(() => {
        this.#uploads = undefined;
      });
    await this.#recorded(() => this.#ask(service));
  }

  // A step of a turn, told only when it changed something: the service is asked every few seconds,
  // and mostly says what it said before (#832).
  async #recorded<T>(step: () => Promise<T>): Promise<T> {
    const drawn = () => JSON.stringify([this.#deps.records(), [...this.#speeds]]);
    const before = drawn();
    const answered = await step();
    if (drawn() !== before) this.#deps.changed();
    return answered;
  }

  async #send(service: MagnetService): Promise<void> {
    const sending = this.#deps
      .records()
      .filter(
        (record): record is MagnetRecord & { magnet: string } =>
          record.status === MagnetStatus.Sending && record.magnet !== null,
      );
    if (sending.length === 0) return;
    try {
      const sent = await service.send(
        sending.map((record) => record.magnet),
        this.#stop.signal,
      );
      sending.forEach((record, index) => {
        const said = sent[index];
        if (said !== undefined) this.#sent(record, said);
      });
    } catch (error) {
      this.#notSent(sending, error);
    }
  }

  // The rows a .torrent file is still to be sent for: not one removed meanwhile, nor one failed as
  // its service was disconnected. One that names no file is of a state an older Scia wrote.
  #torrentsToSend(): MagnetRecord[] {
    return this.#deps
      .records()
      .filter((record) => record.status === MagnetStatus.Sending && record.magnet === null);
  }

  // The .torrent files, one a request, each once (#597): one the service does not take stops none
  // of the others.
  async #sendTorrents(service: MagnetService): Promise<void> {
    const sent = new Set<MagnetRecord>();
    const next = () => this.#torrentsToSend().find((record) => !sent.has(record));
    for (let record = next(); record !== undefined; record = next()) {
      sent.add(record);
      const answers = await this.#recorded(() => this.#sendTorrent(service, record));
      if (!answers) return;
    }
    // Those the service took are asked about now, not a whole pace later.
    if ([...sent].some((record) => record.status === MagnetStatus.Fetching)) this.wake();
  }

  // Whether the service answers: one that does not is sent nothing more this time.
  async #sendTorrent(service: MagnetService, record: MagnetRecord): Promise<boolean> {
    const { id, torrent } = record;
    const bytes =
      torrent === null
        ? undefined
        : await this.#deps.torrentOf(torrent).catch((error: unknown) => {
            this.#deps.logger.warn('torrent_not_read', { error: describeFailure(error) });
          });
    if (torrent === null || bytes === undefined) {
      this.#fail(record, MagnetFailure.TorrentLost);
      return true;
    }
    try {
      const said = await service.sendTorrent(torrent, bytes, this.#stop.signal);
      if (this.#torrentsToSend().includes(record)) this.#sent(record, said);
      return true;
    } catch (error) {
      if (failureOf(error) !== undefined) {
        this.#notSent(this.#torrentsToSend(), error);
        return true;
      }
      const answers = await service.states(this.#stop.signal).then(
        () => true,
        () => false,
      );
      const waiting = this.#torrentsToSend();
      this.#notSent(
        waiting.filter((each) => each === record || !answers),
        error,
      );
      if (!answers || !waiting.includes(record)) return answers;
      const attempts = (this.#attempts.get(id) ?? 0) + 1;
      if (attempts < TORRENT_ATTEMPTS) this.#attempts.set(id, attempts);
      else this.#fail(record, MagnetFailure.Unavailable);
      return true;
    }
  }

  #sent(record: MagnetRecord, said: Sent): void {
    if ('failure' in said) {
      this.#fail(record, said.failure);
      return;
    }
    // Pasted twice, or taken from the account too: one row of the list for one magnet of the
    // service, whichever came first.
    if (this.#deps.records().some((other) => other.serviceId === said.taken.id)) {
      this.#deps.same(record);
      return;
    }
    record.serviceId = said.taken.id;
    // 0 before the service has read the torrent: no size yet.
    record.totalBytes = said.taken.size > 0 ? said.taken.size : null;
    record.status = MagnetStatus.Fetching;
    record.failure = null;
  }

  #notSent(records: readonly MagnetRecord[], error: unknown): void {
    this.#stop.signal.throwIfAborted();
    const failure = failureOf(error);
    for (const record of records) {
      if (failure === undefined) record.failure = MagnetFailure.Unavailable;
      else this.#fail(record, failure);
    }
  }

  async #ask(service: MagnetService): Promise<void> {
    const fetching = this.#deps
      .records()
      .filter((record) => record.status === MagnetStatus.Fetching && record.serviceId !== null);
    if (fetching.length === 0) return;
    let states;
    try {
      states = await service.states(this.#stop.signal);
    } catch (error) {
      this.#stop.signal.throwIfAborted();
      const failure = failureOf(error);
      for (const record of fetching) {
        if (failure === undefined) record.failure = MagnetFailure.Unavailable;
        else this.#fail(record, failure);
      }
      return;
    }
    const ready: MagnetRecord[] = [];
    for (const record of fetching) {
      const state = states.find((each) => each.id === record.serviceId);
      // Gone from the account — deleted on the service's site — or failed there.
      if (state === undefined || state.stage === 'failed') {
        this.#fail(record, MagnetFailure.Failed);
        continue;
      }
      if (state.stage === 'unreadable') {
        if (this.#mine(record)) this.#answeredOddly(record);
        continue;
      }
      // One that is ready has its files still to be answered.
      if (state.stage === 'fetching') this.#odd.delete(record.id);
      if (state.name !== '' && state.name !== 'noname') record.name = state.name;
      record.totalBytes = state.size > 0 ? state.size : null;
      record.downloadedBytes = state.downloaded;
      record.failure = null;
      // A magnet removed while the service answered keeps nothing here.
      if (this.#mine(record)) this.#speeds.set(record.id, state.bytesPerSecond);
      if (state.stage === 'ready') ready.push(record);
    }
    if (ready.length > 0) await this.#collect(service, ready);
  }

  // The files of every magnet ready this turn, in one question (ADR 0014, point 2).
  async #collect(service: MagnetService, ready: readonly MagnetRecord[]): Promise<void> {
    let answered;
    try {
      answered = await service.files(
        ready.map((record) => record.serviceId ?? 0),
        this.#stop.signal,
      );
    } catch (error) {
      this.#stop.signal.throwIfAborted();
      const failure = failureOf(error);
      for (const record of ready) {
        if (failure === undefined) record.failure = MagnetFailure.Unavailable;
        else this.#fail(record, failure);
      }
      return;
    }
    for (const record of ready) {
      if (!this.#mine(record)) continue;
      const files = answered.get(record.serviceId ?? 0);
      if (files === undefined) {
        this.#answeredOddly(record);
        continue;
      }
      if (typeof files === 'string') {
        this.#fail(record, files);
        continue;
      }
      this.#speeds.delete(record.id);
      this.#deps.ready(record, files);
    }
  }
}

// The torrent a row of the list is of, by its hash; undefined for one taken from the account.
export function torrentNamedBy({ magnet, torrent }: MagnetRecord): string | undefined {
  return torrent ?? (magnet === null ? undefined : hashOfMagnet(magnet));
}

// What a magnet is called before the service says: the name it carries, or its hash.
export function nameOfMagnet(magnet: string): string {
  const query = magnet.slice(magnet.indexOf('?') + 1);
  const name = new URLSearchParams(query).get('dn')?.trim();
  return name === undefined || name === '' ? hashOfMagnet(magnet) : name;
}
