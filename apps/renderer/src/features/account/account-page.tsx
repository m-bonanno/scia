import { MagnetStage } from '@scia/core';
import { Button, Stack, Text, Title } from '@viraui/react';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { formatCount } from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { limitLine, nearestItsEndFirst, premiumLine } from './account-left.ts';
import { AccountMagnetRow } from './account-magnet-row.tsx';
import { SaveLinks } from './save-links.tsx';
import { SavedLinkRow } from './saved-link-row.tsx';
import { useAccountLeft } from './use-account-left.ts';
import { type AccountRead, useAccountMagnets } from './use-account-magnets.ts';
import { itemOf, useHeldFocus } from './use-held-focus.ts';
import { useSavedLinks } from './use-saved-links.ts';

const SERVICE = SERVICE_NAME.alldebrid;

// Longer than most first answers: a sentence that comes and goes at once would only flicker.
const SLOW_MS = 1000;
// How long the magnets, answered, wait for what is drawn over them.
const LEFT_WAIT_MS = 1000;

// The hosts with a daily limit drawn before the rest is asked for: two lines of them, or three.
const LIMITS_DRAWN = 8;

// An account holds up to 1,000 magnets: past these, a group's rest is drawn when it is asked for,
// so that the groups under it stay in reach.
const FIRST_DRAWN = 20;

const GROUPS = [
  { stage: MagnetStage.Ready, title: 'Ready magnets' },
  { stage: MagnetStage.Fetching, title: 'Magnets being fetched' },
  { stage: MagnetStage.Failed, title: 'Failed magnets' },
] as const;

interface AccountPageProps {
  // Changes when the page should ask again at once, also after a refusal: Settings closed.
  readonly again: number;
  // The row of the list that a magnet of the account is in, by the service's id of it.
  readonly inList: ReadonlyMap<number, string>;
  // The row of the list that a link was added as, by the link.
  readonly linksInList: ReadonlyMap<string, string>;
  // Leads to a row of the list, by its key.
  readonly onShow: (rowKey: string) => void;
  readonly onBack: () => void;
  readonly tell: (text: string) => void;
  // Said by the region that says what happens in the list, for what the page draws nothing of.
  readonly say: (text: string) => void;
}

// Newest first, as the downloads are; one the service gives no date for, last.
function newestFirst<T>(items: readonly T[], dateOf: (item: T) => string | null): T[] {
  return [...items].sort((a, b) => (dateOf(b) ?? '').localeCompare(dateOf(a) ?? ''));
}

// What is on the connected AllDebrid account (docs/adr/0032-the-alldebrid-page.md): the list says
// what Scia is doing, the page what the account holds.
export function AccountPage({
  again,
  inList,
  linksInList,
  onShow,
  onBack,
  tell,
  say,
}: AccountPageProps): ReactNode {
  const { read, busy, take, remove, restart } = useAccountMagnets(again, tell);
  const { left, asking } = useAccountLeft(again, read);
  const saved = useSavedLinks(again, read, tell, say);
  const [saving, setSaving] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { deleting, ...focus } = useHeldFocus(heading);
  const headingId = useId();

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const unanswered = read.magnets === null && read.trouble === null;
  const slow = useAfter(SLOW_MS, unanswered);
  // What the account has left is drawn over the magnets, and would push them from under a pointer:
  // they are first drawn with it, or without once it takes too long.
  const waited = useAfter(LEFT_WAIT_MS, read.magnets !== null);
  const drawn = left !== null || !asking || waited;

  const onDelete = useCallback(
    (id: number) => {
      deleting(itemOf('magnet', id));
      remove(id);
    },
    [deleting, remove],
  );
  const { remove: removeLink } = saved;
  const onDeleteLink = useCallback(
    (link: string) => {
      deleting(itemOf('link', link));
      removeLink(link);
    },
    [deleting, removeLink],
  );
  const onShowLink = useCallback(
    (rowKey: string | undefined) => {
      if (rowKey === undefined) onBack();
      else onShow(rowKey);
    },
    [onBack, onShow],
  );

  const magnets = drawn ? newestFirst(read.magnets ?? [], ({ addedAt }) => addedAt) : [];
  const links = drawn ? newestFirst(saved.links ?? [], ({ savedAt }) => savedAt) : [];
  const limits = left?.limits ?? null;
  return (
    <Stack
      fullWidth
      fullHeight
      render={<section aria-labelledby={headingId} />}
      {...focus}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onBack();
      }}
    >
      <ScrollRoom className="list-room room-under-notices">
        <Stack hAlign="center">
          <Stack fullWidth maxWidth="48rem" hPadding="l" vPadding={['xs', 'xl']} rowGap="l">
            <Stack rowGap="xs">
              <Stack direction="row" wrap vAlign="baseline" columnGap="m">
                <Title ref={heading} size="4" render={<h1 id={headingId} tabIndex={-1} />}>
                  {SERVICE}
                </Title>
                {left !== null && (
                  <Text size="s" tone="muted" trim={false} render={<p />}>
                    {premiumLine(left.account)}
                  </Text>
                )}
                <Button
                  ref={saveButton}
                  className="at-end"
                  size="s"
                  variant="secondary"
                  aria-expanded={saving}
                  onClick={() => {
                    setSaving(!saving);
                  }}
                >
                  Save links
                </Button>
              </Stack>
              <Text size="s" tone="muted" trim={false} render={<p role="status" />}>
                {unanswered && slow ? `Asking ${SERVICE}…` : stateOf(read)}
              </Text>
            </Stack>
            {saving && (
              <SaveLinks
                onSave={saved.save}
                tell={tell}
                opener={saveButton}
                onClose={() => {
                  setSaving(false);
                }}
              />
            )}
            {limits === null && !asking && read.trouble === null && (
              <Text size="s" tone="muted" hPadding="m" trim={false} render={<p />}>
                {SERVICE} did not say what the account has left today. Scia asks again soon.
              </Text>
            )}
            {limits !== null && limits.length > 0 && (
              <Group title="Left today" count={limits.length} first={LIMITS_DRAWN} inLines>
                {nearestItsEndFirst(limits).map((limit) => (
                  <Stack key={limit.host} render={<li />}>
                    <Text size="s" trim={false}>
                      {limit.host}{' '}
                      <Text tone={limit.left === 0 ? 'danger' : 'muted'}>{limitLine(limit)}</Text>
                    </Text>
                  </Stack>
                ))}
              </Group>
            )}
            {GROUPS.map(({ stage, title }) => {
              const group = magnets.filter((magnet) => magnet.stage === stage);
              return (
                group.length > 0 && (
                  <Group
                    key={stage}
                    title={`${title} ${formatCount(group.length)}`}
                    count={group.length}
                    first={FIRST_DRAWN}
                  >
                    {group.map((magnet) => (
                      <AccountMagnetRow
                        key={magnet.id}
                        magnet={magnet}
                        listedAt={inList.get(magnet.id)}
                        busy={busy.has(magnet.id)}
                        onTake={take}
                        onRestart={restart}
                        onDelete={onDelete}
                        onShow={onShow}
                      />
                    ))}
                  </Group>
                )
              );
            })}
            {links.length > 0 && (
              <Group
                title={`Saved links ${formatCount(links.length)}`}
                count={links.length}
                first={FIRST_DRAWN}
              >
                {links.map((each) => {
                  const listedAt = linksInList.get(each.link);
                  return (
                    <SavedLinkRow
                      key={each.link}
                      saved={each}
                      listed={listedAt !== undefined || saved.taken.has(each.link)}
                      listedAt={listedAt}
                      busy={saved.busy.has(each.link)}
                      onTake={saved.take}
                      onDelete={onDeleteLink}
                      onShow={onShowLink}
                    />
                  );
                })}
              </Group>
            )}
            {saved.failed && read.trouble === null && (
              <Text size="s" tone="muted" hPadding="m" trim={false} render={<p />}>
                {SERVICE} did not say which links are saved there. Scia asks again soon.
              </Text>
            )}
          </Stack>
        </Stack>
      </ScrollRoom>
    </Stack>
  );
}

// Whether something has gone on for this long, once: it stays true after.
function useAfter(ms: number, goesOn: boolean): boolean {
  const [after, setAfter] = useState(false);
  useEffect(() => {
    if (!goesOn) return undefined;
    const timer = setTimeout(() => {
      setAfter(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [ms, goesOn]);
  return after;
}

// The sentence of the page's state, said in its status region: empty while it connects, and
// beside a list from before when the last ask gave none.
function stateOf({ magnets, trouble }: AccountRead): string {
  if (trouble !== null && trouble.text !== null) {
    if (magnets !== null) return `${trouble.text} This is the list from before.`;
    return trouble.heals ? `${trouble.text} Scia asks again soon.` : trouble.text;
  }
  if (magnets?.length === 0) {
    return `No magnets on the ${SERVICE} account. A magnet pasted in Scia is added to it.`;
  }
  return '';
}

interface GroupProps {
  readonly title: string;
  readonly count: number;
  // How many are drawn before the rest is asked for.
  readonly first: number;
  // Short facts, one after the other on a line, rather than rows.
  readonly inLines?: boolean;
  readonly children: readonly ReactNode[];
}

function Group({ title, count, first, inLines = false, children }: GroupProps): ReactNode {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const titleId = useId();
  return (
    <Stack rowGap="s">
      <Text
        size="s"
        weight="semibold"
        tone="muted"
        hPadding="m"
        trim={false}
        render={<h2 id={titleId} />}
      >
        {title}
      </Text>
      <Stack
        ref={list}
        rowGap={inLines ? 'xs' : 's'}
        {...(inLines && { direction: 'row', wrap: true, columnGap: 'l' })}
        hPadding={inLines ? 'm' : [0, 0]}
        render={<ul aria-labelledby={titleId} />}
      >
        {all ? children : children.slice(0, first)}
      </Stack>
      {!all && count > first && (
        <Stack hAlign="center">
          <Button
            size="s"
            variant="flat"
            onClick={() => {
              flushSync(() => {
                setAll(true);
              });
              // The button leaves under its own press: the focus goes on where it stood.
              const next = list.current?.children[first];
              if (!(next instanceof HTMLElement)) return;
              next.setAttribute('tabindex', '-1');
              next.focus();
            }}
          >
            {`Show all ${formatCount(count)}`}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
