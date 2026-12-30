import type { Download } from '@scia/contracts';
import { DownloadStatus, FileKind } from '@scia/core';

// A ready link's name is a guess from its address until it starts: a site's page is "watch", a
// file host's an "….html". A video's page is named by the title its site gives, and a file host's
// link by what the connected service calls its file, read while it is ready, until the file is
// named (#285, #805); one that names no kind of file otherwise by its address.
// The title is text: React writes it as such, never as markup.
export function shownName(download: Download): string {
  if (download.title !== null) return download.title;
  if (download.status !== DownloadStatus.Ready || download.kind !== FileKind.Other) {
    return download.fileName;
  }
  return addressOf(download.url);
}

// The site a link is on, as people call it.
export const siteOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

// A link as its site is called, without what every link begins with.
export function addressOf(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '');
}
