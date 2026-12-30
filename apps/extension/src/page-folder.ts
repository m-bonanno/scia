// Each run of escapes by itself: one that is no text stays as it is written.
const decoded = (text: string) =>
  text.replace(/(?:%[\da-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

const comparable = (address: string): string | undefined => {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  url.hash = '';
  return decoded(url.href);
};

// A page with no title has its address as one, given by the browser: without its scheme, and with
// some of its escapes decoded.
function isAddress(title: string, address: string): boolean {
  const own = comparable(address);
  const { protocol } = new URL(address);
  return [title, `${protocol}//${title}`].some((read) => comparable(read) === own);
}

// What the folder of a page's files is called (#940): its title, or its host's name. Scia makes the
// name safe.
export function folderNameOf(
  title: string | undefined,
  address: string | undefined,
): string | undefined {
  const name = title?.trim() ?? '';
  const isPage = address !== undefined && URL.canParse(address);
  if (name !== '' && !(isPage && isAddress(name, address))) return name;
  return isPage ? new URL(address).hostname : undefined;
}
