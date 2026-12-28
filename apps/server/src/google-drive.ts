// The files of Google Drive shared with anyone (docs/adr/0038): their link is of a page that shows
// the file, and Google gives the file at an address of its own.

import { PageFailure } from '@scia/core';
import type { RemoteFile } from './remote-source.ts';

const PAGES = 'drive.google.com';
const FILES = 'drive.usercontent.google.com';
const DOCUMENTS = 'docs.google.com';
const FILE_PATH = /^(?:\/a\/[^/]+)?\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/;
const BY_QUERY = /^\/(?:u\/\d+\/)?(?:open|uc)$/;
const ID = /^[\w-]+$/;

function idOf({ hostname, pathname, searchParams }: URL): string | undefined {
  const isAsked =
    (hostname === PAGES && BY_QUERY.test(pathname)) ||
    (hostname === DOCUMENTS && pathname === '/uc') ||
    (hostname === FILES && pathname === '/download');
  if (isAsked) return searchParams.get('id') ?? undefined;
  return hostname === PAGES ? FILE_PATH.exec(pathname)?.[1] : undefined;
}

// What a page Google answered in the place of a file is; undefined when it is the file itself, a page
// someone shared.
export function driveRefusalOf({ isPage, fileName, url }: RemoteFile): PageFailure | undefined {
  if (!isPage) return undefined;
  const landed = url === undefined ? undefined : new URL(url).hostname;
  // Where Google sends whoever may not see a file.
  if (landed === 'accounts.google.com') return PageFailure.SignIn;
  const isTheFile = landed === FILES && /\.x?html?$/i.test(fileName ?? '');
  return isTheFile ? undefined : PageFailure.SiteBusy;
}

// The address of the file a link of Drive shows; undefined for any other link.
export function driveAddressOf(link: string): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const url = new URL(link);
  const id = idOf(url);
  if (id === undefined || !ID.test(id)) return undefined;
  const file = new URL(`https://${FILES}/download`);
  file.searchParams.set('id', id);
  file.searchParams.set('export', 'download');
  // "Download anyway": Google asks for the click when a file is too large for it to scan for viruses.
  file.searchParams.set('confirm', 't');
  const key = url.searchParams.get('resourcekey');
  if (key !== null) file.searchParams.set('resourcekey', key);
  return file.href;
}
