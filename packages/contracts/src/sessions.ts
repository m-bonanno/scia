import { z } from 'zod';
import { type IntegrationId, isIntegrationId } from './integrations.ts';
import { isSiteId, SessionIntent, SiteId } from './site-sessions.ts';

// What main keeps sealed by the system: the key of a service, the session of a site.
export type VaultName = IntegrationId | SiteId;

export function isVaultName(value: unknown): value is VaultName {
  return isIntegrationId(value) || isSiteId(value);
}

// What a cookie holds becomes a line of a file (docs/adr/0034): no character may end that line or
// its field.
const field = z.string().regex(/^\P{Cc}*$/u);

export const sessionCookieSchema = z.object({
  name: field.min(1),
  value: field,
  domain: field.min(1),
  path: field.startsWith('/'),
  secure: z.boolean(),
  httpOnly: z.boolean(),
  // Sent to that very host, and to no name under it.
  hostOnly: z.boolean(),
  // In seconds since 1970; null for one that ends with the browser.
  expires: z.number().nullable(),
});
export type SessionCookie = z.infer<typeof sessionCookieSchema>;

export const sessionCookiesSchema = z.array(sessionCookieSchema).min(1);

// What the extension sends: the cookies sealed, and in the clear what the seal is bound to.
export const sealedSessionSchema = z.object({
  site: z.enum(SiteId),
  intent: z.enum(SessionIntent),
  number: z.string(),
  sealed: z.string(),
});
export type SealedSession = z.infer<typeof sealedSessionSchema>;

// The number the extension chooses, over which Scia signs what it holds.
export const nonceSchema = z.string().regex(/^[\w-]{16,64}$/);

export const heldSessionsSchema = z.object({
  sites: z.array(z.enum(SiteId)),
  // Good for one session, within a minute.
  number: z.string(),
  signature: z.string(),
});
export type HeldSessions = z.infer<typeof heldSessionsSchema>;

// A site Scia keeps a session of, as Settings lists it: never a cookie.
export const keptSiteSchema = z.object({
  site: z.enum(SiteId),
  // Kept, and not read back at this start: not used, and still there to be forgotten.
  notRead: z.boolean(),
});
export type KeptSite = z.infer<typeof keptSiteSchema>;
