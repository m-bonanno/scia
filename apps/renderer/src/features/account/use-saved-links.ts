import { ApiErrorCode, type SavedLink } from '@scia/contracts';
import { useCallback, useState } from 'react';
import type { Added } from '@/features/downloads/add-bar.tsx';
import type { Pasted } from '@/features/downloads/pasted.ts';
import { countOf } from '@/features/downloads/selection-status.ts';
import { api, ApiError } from '@/lib/api.ts';
import {
  errorMessage,
  linksNotSavedMessage,
  savedLinksMessage,
  SERVICE_NAME,
} from '@/lib/messages.ts';
import type { AccountRead } from './use-account-magnets.ts';
import { useAsked } from './use-asked.ts';

interface SavedLinks {
  // The last the service said; null before the first.
  readonly links: readonly SavedLink[] | null;
  readonly failed: boolean;
  // Those something was asked of, and no answer came yet.
  readonly busy: ReadonlySet<string>;
  // Those added to Scia's list from the page since it opened.
  readonly taken: ReadonlySet<string>;
  readonly take: (link: string) => void;
  readonly remove: (link: string) => void;
  readonly save: (pasted: Pasted) => Promise<Added>;
}

const NONE: ReadonlySet<string> = new Set();

// Read when the page opens and after each change, not at every turn of the magnets.
async function askForTheLinks() {
  return { value: await api.savedLinks(), standsMs: Infinity };
}

// The links saved on the account (#595).
export function useSavedLinks(
  again: number,
  read: AccountRead,
  tell: (text: string) => void,
  say: (text: string) => void,
): SavedLinks {
  const { answer, failed, askAgain } = useAsked(askForTheLinks, again, read);
  const [busy, setBusy] = useState(NONE);
  const [taken, setTaken] = useState(NONE);
  // Deleted since the last answer: the next, asked for at once, says it.
  const [gone, setGone] = useState(NONE);
  const [since, setSince] = useState(answer);
  if (since !== answer) {
    setSince(answer);
    setGone(NONE);
  }

  const ask = useCallback(
    (link: string, request: Promise<void>, failure: (error: unknown) => string) => {
      setBusy((before) => new Set(before).add(link));
      request
        .catch((error: unknown) => {
          tell(failure(error));
        })
        .finally(() => {
          setBusy((before) => new Set([...before].filter((each) => each !== link)));
        });
    },
    [tell],
  );
  const take = useCallback(
    (link: string) => {
      ask(
        link,
        api.addDownloads([link]).then(() => {
          setTaken((before) => new Set(before).add(link));
        }),
        errorMessage,
      );
    },
    [ask],
  );
  const remove = useCallback(
    (link: string) => {
      ask(
        link,
        api
          .deleteSavedLinks([link])
          .then(() => {
            setGone((before) => new Set(before).add(link));
          })
          // Also with no answer: it may be deleted all the same.
          .finally(askAgain),
        savedLinksMessage,
      );
    },
    [ask, askAgain],
  );
  // One a request, so that one the service does not save is told from the others. Without an answer
  // about one, the rest are not asked for: the field keeps them.
  const save = useCallback(
    async ({ links, magnets }: Pasted): Promise<Added> => {
      const left: string[] = [];
      let refusal: string | null = null;
      for (const [index, link] of links.entries()) {
        try {
          await api.saveLink(link);
        } catch (error) {
          if (error instanceof ApiError && error.code === ApiErrorCode.LinkRefused) {
            left.push(link);
            refusal = linksNotSavedMessage(left.length);
            continue;
          }
          left.push(...links.slice(index));
          refusal = `${left.length === 1 ? 'The link was' : `${countOf(left.length, 'link')} were`} not saved. ${savedLinksMessage(error)}`;
          break;
        }
      }
      if (links.length > 0) askAgain();
      const saved = links.length - left.length;
      if (saved > 0) {
        say(`Saved ${countOf(saved, 'link')} on ${SERVICE_NAME.alldebrid}.`);
      }
      refusal ??=
        magnets.length === 0 ? null : 'Magnets are not saved. Paste them in the field above.';
      if (refusal === null) return { taken: true };
      return { taken: false, refusal, left: [...left, ...magnets].join(' ') };
    },
    [askAgain, say],
  );

  return {
    links: answer?.filter(({ link }) => !gone.has(link)) ?? null,
    failed,
    busy,
    taken,
    take,
    remove,
    save,
  };
}
