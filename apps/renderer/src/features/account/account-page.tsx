import type { AccountMagnet } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Button, Stack, Text, Title } from '@viraui/react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { isWindowBlur } from '@/components/window-blur.ts';
import { formatCount } from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { limitLine, nearestItsEndFirst, premiumLine } from './account-left.ts';
import { AccountMagnetRow } from './account-magnet-row.tsx';
import { useAccountLeft } from './use-account-left.ts';
import { type AccountRead, useAccountMagnets } from './use-account-magnets.ts';

const SERVICE = SERVICE_NAME.alldebrid;

// Longer than most first answers: a sentence that comes and goes at once would only flicker.
const SLOW_MS = 1000;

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
  // Leads to a row of the list, by its key.
  readonly onShow: (rowKey: string) => void;
  readonly onBack: () => void;
  readonly tell: (text: string) => void;
}

// Newest first, as the downloads are; one the service gives no date for, last.
function newestFirst(magnets: readonly AccountMagnet[]): AccountMagnet[] {
  return [...magnets].sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
}

// What is on the connected AllDebrid account (docs/adr/0032-the-alldebrid-page.md): the list says
// what Scia is doing, the page what the account holds.
export function AccountPage({ again, inList, onShow, onBack, tell }: AccountPageProps): ReactNode {
  const { read, taken, take } = useAccountMagnets(again, tell);
  const { left, settled } = useAccountLeft(again, read);
  const heading = useRef<HTMLHeadingElement>(null);
  // What held the focus in the page, as long as the focus has gone nowhere else since.
  const held = useRef<Element | null>(null);
  const headingId = useId();

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const unanswered = read.magnets === null && read.trouble === null;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  // A row that left the page under the focus — the magnet gone from the account — hands the
  // focus to the heading; a focus that went elsewhere meanwhile has let go of the row already.
  useLayoutEffect(() => {
    if (held.current !== null && !held.current.isConnected) heading.current?.focus();
  });

  // What the account has left is drawn over the magnets: they wait for it, or it would push them
  // from under a pointer.
  const magnets = settled || slow ? newestFirst(read.magnets ?? []) : [];
  const limits = nearestItsEndFirst(left?.limits ?? []);
  return (
    <Stack
      fullWidth
      fullHeight
      render={<section aria-labelledby={headingId} />}
      onFocus={(event) => {
        held.current = event.target;
      }}
      onBlur={(event) => {
        if (isWindowBlur(event)) return;
        const to = event.relatedTarget;
        if (to === null || !event.currentTarget.contains(to)) held.current = null;
      }}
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
              </Stack>
              <Text size="s" tone="muted" trim={false} render={<p role="status" />}>
                {unanswered && slow ? `Asking ${SERVICE}…` : stateOf(read)}
              </Text>
            </Stack>
            {limits.length > 0 && (
              <Group title="Left today" count={limits.length} first={LIMITS_DRAWN} inLines>
                {limits.map((limit) => (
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
                        taken={taken.has(magnet.id)}
                        onTake={take}
                        onShow={onShow}
                      />
                    ))}
                  </Group>
                )
              );
            })}
          </Stack>
        </Stack>
      </ScrollRoom>
    </Stack>
  );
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
