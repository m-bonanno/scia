import { type SessionCookie, sessionCookieSchema } from '@scia/contracts';
import { z } from 'zod';

// A cookie a site gave yt-dlp as to any visitor, or that yt-dlp's reader of the site added: named
// for a format of a page read with no session (docs/adr/0009, point 5). Its name and value go in a
// header: nothing in them may end it, or the cookie.
export const visitorCookieSchema = sessionCookieSchema.omit({ httpOnly: true }).extend({
  name: z.string().regex(/^[\t\x20-\x3a\x3c\x3e-\x7e\x80-\xff]+$/),
  value: z.string().regex(/^[\t\x20-\x3a\x3c-\x7e\x80-\xff]*$/),
});
export type VisitorCookie = z.infer<typeof visitorCookieSchema>;

const ATTRIBUTES: ReadonlySet<string> = new Set(['Domain', 'Path', 'Secure', 'Expires', 'Version']);

// yt-dlp writes between quotes a value that holds more than plain letters, some of them by their
// code in octal; a host that signs with the value refuses it written so.
function asSet(written: string): string {
  if (!/^".*"$/s.test(written)) return written;
  return written
    .slice(1, -1)
    .replace(/\\([0-3][0-7]{2}|.)/g, (_, escaped: string) =>
      escaped.length === 3 ? String.fromCharCode(Number.parseInt(escaped, 8)) : escaped,
    );
}

// The `cookies` of a format, as yt-dlp writes them: each `name=value`, then what says where it goes,
// all parted by `; `. One that cannot be read or sent is left out alone.
export function visitorCookiesOf(value: unknown): VisitorCookie[] {
  if (typeof value !== 'string') return [];
  const read: { name: string; value: string | undefined; said: Map<string, string> }[] = [];
  for (const part of value.split('; ')) {
    const at = part.indexOf('=');
    const name = at === -1 ? part : part.slice(0, at);
    const given = at === -1 ? undefined : part.slice(at + 1);
    const last = read.at(-1);
    // One the cookie has already is a cookie of that name: it never widens the one before it.
    if (last !== undefined && ATTRIBUTES.has(name) && !last.said.has(name)) {
      last.said.set(name, given ?? '');
    } else {
      read.push({ name, value: given === undefined ? undefined : asSet(given), said: new Map() });
    }
  }
  return read.flatMap(({ name, value, said }) => {
    const domain = said.get('Domain')?.toLowerCase();
    const expires = said.get('Expires');
    const cookie = visitorCookieSchema.safeParse({
      name,
      value,
      domain,
      path: said.get('Path'),
      secure: said.has('Secure'),
      hostOnly: domain?.startsWith('.') === false,
      expires: expires === undefined ? null : Number(expires),
    });
    return cookie.success ? [cookie.data] : [];
  });
}

// The cookies a browser sends with a request to this address; empty when none is for it.
export function cookieHeader(
  cookies: readonly Omit<SessionCookie, 'httpOnly'>[],
  { protocol, hostname, pathname }: URL,
): string {
  const now = Date.now() / 1000;
  return cookies
    .filter(({ domain, path, secure, hostOnly, expires }) => {
      const host = domain.replace(/^\./, '');
      const isHost = hostname === host || (!hostOnly && hostname.endsWith(`.${host}`));
      const isPath = pathname === path || pathname.startsWith(path.replace(/\/?$/, '/'));
      const isSecure = !secure || protocol === 'https:';
      return isHost && isPath && isSecure && (expires === null || expires > now);
    })
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ');
}
