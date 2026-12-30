import { ApiErrorCode, inBatches, type SavedLink } from '@scia/contracts';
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
import type { ActOn } from './account-actions.ts';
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
  readonly take: ActOn<string>;
  readonly remove: ActOn<string>;
  readonly save: (pasted: Pasted) => Promise<Added>;
  // Those the last "Save links" saved, once an answer lists them.
  readonly arrived: ReadonlySet<string>;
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
  say: (text: string) => void,
): SavedLinks {
  const { answer, asking, failed, askAgain } = useAsked(askForTheLinks, again, read);
  const [busy, setBusy] = useState(NONE);
  const [taken, setTaken] = useState(NONE);
  // Deleted since the last answer: the next, asked for at once, says it.
  const [gone, setGone] = useState(NONE);
  const [justSaved, setJustSaved] = useState(NONE);
  const [arrived, setArrived] = useState(NONE);
  const [since, setSince] = useState(answer);
  if (since !== answer) {
    setSince(answer);
    setGone(NONE);
    if (justSaved.size > 0) {
      setArrived(justSaved);
      setJustSaved(NONE);
    }
  }
  // Not listed by the answer that followed: a later one would move the page under a person who has
  // gone on.
  const [wasAsking, setWasAsking] = useState(asking);
  if (wasAsking !== asking) {
    setWasAsking(asking);
    if (!asking) setJustSaved(NONE);
  }

  // Without an answer about some, the rest are not asked for.
  const ask = useCallback(
    async (
      links: readonly string[],
      request: (links: readonly string[]) => Promise<unknown>,
      onDone: (links: readonly string[]) => void,
      failure: (error: unknown) => string,
    ) => {
      setBusy((before) => new Set([...before, ...links]));
      let done = 0;
      let why: string | null = null;
      for (const batch of inBatches(links)) {
        try {
          await request(batch);
        } catch (error) {
          why = failure(error);
          break;
        }
        done += batch.length;
        onDone(batch);
      }
      const asked = new Set(links);
      setBusy((before) => new Set([...before].filter((each) => !asked.has(each))));
      return { done, refused: links.length - done, why };
    },
    [],
  );
  const take = useCallback<ActOn<string>>(
    (links) =>
      ask(
        links,
        (batch) => api.addDownloads(batch),
        (batch) => {
          setTaken((before) => new Set([...before, ...batch]));
        },
        errorMessage,
      ),
    [ask],
  );
  const remove = useCallback<ActOn<string>>(
    async (links) => {
      const outcome = await ask(
        links,
        (batch) => api.deleteSavedLinks(batch),
        (batch) => {
          setGone((before) => new Set([...before, ...batch]));
        },
        savedLinksMessage,
      );
      // Also with no answer: they may be deleted all the same.
      if (links.length > 0) askAgain();
      return outcome;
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
        const refused = new Set(left);
        setJustSaved(new Set(links.filter((link) => !refused.has(link))));
        say(`Saved ${countOf(saved, 'link')} on ${SERVICE_NAME.alldebrid}.`);
      }
      refusal ??=
        magnets.length === 0 ? null : 'Magnets are not saved. Paste them in the field above.';
      if (refusal === null) return { taken: true };
      return { taken: false, refusal, notices: [refusal], left: [...left, ...magnets].join(' ') };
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
    arrived,
  };
}
