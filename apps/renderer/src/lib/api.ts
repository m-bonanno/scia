import {
  type AccountMagnet,
  type AccountMagnetActed,
  accountMagnetActedSchema,
  accountMagnetSchema,
  type AddDownloads,
  API_PREFIX,
  ApiErrorCode,
  type Bundle,
  bundleSchema,
  type Download,
  type DownloadsRemoved,
  downloadsRemovedSchema,
  downloadSchema,
  errorEnvelopeSchema,
  type Integration,
  type IntegrationLeft,
  integrationLeftSchema,
  type IntegrationCode,
  integrationCodeSchema,
  IntegrationId,
  integrationSchema,
  type Magnet,
  magnetSchema,
  type RowsActed,
  rowsActedSchema,
  type SavedLink,
  savedLinkSchema,
  type Settings,
  type SettingsPatch,
  settingsSchema,
  type StartedNow,
  startedNowSchema,
  type KeptSite,
  keptSiteSchema,
  type SiteId,
} from '@scia/contracts';
import { z } from 'zod';
import { bridge } from './bridge.ts';

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function authorization(): Record<string, string> {
  const token = bridge()?.apiToken;
  return token === undefined || token === '' ? {} : { authorization: `Bearer ${token}` };
}

async function request<T>(
  path: string,
  schema: z.ZodType<T> | null,
  init: RequestInit = {},
  type = 'application/json',
): Promise<T> {
  const response = await fetch(`${API_PREFIX}${path}`, {
    ...init,
    headers: { 'content-type': type, ...authorization() },
  });
  if (!response.ok) {
    const envelope = errorEnvelopeSchema.safeParse(await response.json().catch(() => null));
    throw envelope.success
      ? new ApiError(response.status, envelope.data.error.code, envelope.data.error.message)
      : new ApiError(response.status, ApiErrorCode.InternalError, 'No error envelope.');
  }
  if (schema === null) return undefined as T;
  // What crosses the wire is checked on this side too.
  return z.object({ data: schema }).parse(await response.json()).data;
}

function actOnList(path: string, ids: readonly string[]): Promise<RowsActed> {
  return request(path, rowsActedSchema, { method: 'POST', body: JSON.stringify({ ids }) });
}

const savedLinksPath = `/integrations/${IntegrationId.AllDebrid}/links`;

function changeAccount(
  change: 'take' | 'delete' | 'restart',
  ids: readonly number[],
): Promise<AccountMagnetActed[]> {
  return request(`/magnets/account/${change}`, z.array(accountMagnetActedSchema), {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

// Links added in another way than "Download" adds them (#757).
export type HowAdded = Pick<AddDownloads, 'folder' | 'start'>;

export const api = {
  addDownloads: (urls: readonly string[], how: HowAdded = {}): Promise<Download[]> =>
    request('/downloads', z.array(downloadSchema), {
      method: 'POST',
      body: JSON.stringify({ urls, ...how }),
    }),
  // Magnets for the connected service to fetch (#137): the page sends them, and never reads one back.
  addMagnets: (magnets: readonly string[], folder?: string): Promise<Magnet[]> =>
    request('/magnets', z.array(magnetSchema), {
      method: 'POST',
      body: JSON.stringify({ magnets, folder }),
    }),
  // A .torrent file, its bytes alone: what it is called stays on this side (#597).
  addTorrent: (file: Blob): Promise<Magnet> =>
    request(
      '/magnets/torrents',
      magnetSchema,
      { method: 'POST', body: file },
      'application/x-bittorrent',
    ),
  // The magnets of the connected service's account (#138).
  accountMagnets: (): Promise<AccountMagnet[]> =>
    request('/magnets/account', z.array(accountMagnetSchema)),
  // Taken into Scia's list (#138), off the account, or started again there (#594): what became of
  // each.
  takeAccountMagnets: (ids: readonly number[]): Promise<AccountMagnetActed[]> =>
    changeAccount('take', ids),
  deleteAccountMagnets: (ids: readonly number[]): Promise<AccountMagnetActed[]> =>
    changeAccount('delete', ids),
  restartAccountMagnets: (ids: readonly number[]): Promise<AccountMagnetActed[]> =>
    changeAccount('restart', ids),
  // The links saved on the account (#595).
  savedLinks: (): Promise<SavedLink[]> => request(savedLinksPath, z.array(savedLinkSchema)),
  saveLink: (link: string): Promise<void> =>
    request(savedLinksPath, null, { method: 'POST', body: JSON.stringify({ link }) }),
  deleteSavedLinks: (links: readonly string[]): Promise<void> =>
    request(`${savedLinksPath}/delete`, null, { method: 'POST', body: JSON.stringify({ links }) }),
  retryMagnet: (id: string): Promise<Magnet> =>
    request(`/magnets/${encodeURIComponent(id)}/retry`, magnetSchema, { method: 'POST' }),
  removeMagnet: (id: string): Promise<void> =>
    request(`/magnets/${encodeURIComponent(id)}`, null, { method: 'DELETE' }),
  // A link that opens into several files (#181): the files chosen, by their place in its list.
  startBundle: (id: string, files: readonly number[]): Promise<Download[]> =>
    request(`/bundles/${encodeURIComponent(id)}/start`, z.array(downloadSchema), {
      method: 'POST',
      body: JSON.stringify({ files }),
    }),
  retryBundle: (id: string): Promise<Bundle> =>
    request(`/bundles/${encodeURIComponent(id)}/retry`, bundleSchema, { method: 'POST' }),
  removeBundle: (id: string): Promise<void> =>
    request(`/bundles/${encodeURIComponent(id)}`, null, { method: 'DELETE' }),
  start: (id: string): Promise<Download> =>
    request(`/downloads/${encodeURIComponent(id)}/start`, downloadSchema, { method: 'POST' }),
  startReady: (): Promise<Download[]> =>
    request('/downloads/start-ready', z.array(downloadSchema), { method: 'POST' }),
  // Every download at once, and what is added until they are resumed (#648).
  pauseAll: (): Promise<RowsActed> =>
    request('/downloads/pause-all', rowsActedSchema, { method: 'POST' }),
  resumeAll: (): Promise<RowsActed> =>
    request('/downloads/resume-all', rowsActedSchema, { method: 'POST' }),
  // The completed downloads the person counted off the list, the files kept (#215, #329).
  clearCompleted: (ids: readonly string[]): Promise<void> =>
    request('/downloads/clear-completed', null, { method: 'POST', body: JSON.stringify({ ids }) }),
  pause: (id: string): Promise<Download> =>
    request(`/downloads/${encodeURIComponent(id)}/pause`, downloadSchema, { method: 'POST' }),
  resume: (id: string): Promise<Download> =>
    request(`/downloads/${encodeURIComponent(id)}/resume`, downloadSchema, { method: 'POST' }),
  // Many downloads in one request (#214): those that moved on or left are passed over, and the
  // answer counts the ones acted on.
  pauseMany: (ids: readonly string[]): Promise<RowsActed> => actOnList('/downloads/pause', ids),
  resumeMany: (ids: readonly string[]): Promise<RowsActed> => actOnList('/downloads/resume', ids),
  retryMany: (ids: readonly string[]): Promise<RowsActed> => actOnList('/downloads/retry', ids),
  // A finished file stays on the disk; an unfinished one's bytes are thrown away.
  removeMany: (ids: readonly string[]): Promise<DownloadsRemoved> =>
    request('/downloads/remove', downloadsRemovedSchema, {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  startMany: (ids: readonly string[]): Promise<RowsActed> => actOnList('/downloads/start', ids),
  limitSpeed: (id: string, speedLimitBytesPerSecond: number | null): Promise<Download> =>
    request(`/downloads/${encodeURIComponent(id)}/speed-limit`, downloadSchema, {
      method: 'PUT',
      body: JSON.stringify({ speedLimitBytesPerSecond }),
    }),
  // Queued downloads started at once; the answer names those sent back to make room (#492).
  startNow: (id: string): Promise<StartedNow> =>
    request(`/downloads/${encodeURIComponent(id)}/start-now`, startedNowSchema, {
      method: 'POST',
    }),
  startNowMany: (ids: readonly string[]): Promise<StartedNow> =>
    request('/downloads/start-now', startedNowSchema, {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  retryMagnets: (ids: readonly string[]): Promise<RowsActed> => actOnList('/magnets/retry', ids),
  removeMagnets: (ids: readonly string[]): Promise<RowsActed> => actOnList('/magnets/remove', ids),
  retryBundles: (ids: readonly string[]): Promise<RowsActed> => actOnList('/bundles/retry', ids),
  removeBundles: (ids: readonly string[]): Promise<RowsActed> => actOnList('/bundles/remove', ids),
  remove: (id: string): Promise<void> =>
    request(`/downloads/${encodeURIComponent(id)}`, null, { method: 'DELETE' }),
  settings: (): Promise<Settings> => request('/settings', settingsSchema),
  updateSettings: (patch: SettingsPatch): Promise<Settings> =>
    request('/settings', settingsSchema, { method: 'PATCH', body: JSON.stringify(patch) }),
  // The sites whose session Scia keeps, never a cookie of theirs.
  siteSessions: (): Promise<KeptSite[]> => request('/sessions', z.array(keptSiteSchema)),
  forgetSiteSession: (site: SiteId): Promise<void> =>
    request(`/sessions/${encodeURIComponent(site)}`, null, { method: 'DELETE' }),
  integrations: (): Promise<Integration[]> => request('/integrations', z.array(integrationSchema)),
  integrationLeft: (id: IntegrationId): Promise<IntegrationLeft> =>
    request(`/integrations/${encodeURIComponent(id)}/left`, integrationLeftSchema),
  // The key goes to the engine and is never read back: no answer carries it.
  connectIntegration: (id: IntegrationId, apiKey: string): Promise<Integration> =>
    request(`/integrations/${encodeURIComponent(id)}`, integrationSchema, {
      method: 'PUT',
      body: JSON.stringify({ apiKey }),
    }),
  disconnectIntegration: (id: IntegrationId): Promise<void> =>
    request(`/integrations/${encodeURIComponent(id)}`, null, { method: 'DELETE' }),
  // A code to confirm on the service's site: the engine waits for it, and connects the key the
  // service gives — which never reaches the page.
  startIntegrationCode: (id: IntegrationId): Promise<IntegrationCode> =>
    request(`/integrations/${encodeURIComponent(id)}/code`, integrationCodeSchema, {
      method: 'POST',
    }),
  integrationCode: (id: IntegrationId): Promise<IntegrationCode> =>
    request(`/integrations/${encodeURIComponent(id)}/code`, integrationCodeSchema),
  // With a code named, the engine forgets that one only.
  cancelIntegrationCode: (id: IntegrationId, code?: string): Promise<void> =>
    request(
      `/integrations/${encodeURIComponent(id)}/code${code === undefined ? '' : `?code=${encodeURIComponent(code)}`}`,
      null,
      { method: 'DELETE' },
    ),
};
