import type { AccountMagnet } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Button, Stack, Text, Title } from '@viraui/react';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { isWindowBlur } from '@/components/window-blur.ts';
import { formatCount } from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { AccountMagnetRow } from './account-magnet-row.tsx';
import { type AccountRead, useAccountMagnets } from './use-account-magnets.ts';

const SERVICE = SERVICE_NAME.alldebrid;

// Longer than most first answers: a sentence that comes and goes at once would only flicker.
const SLOW_MS = 1000;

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
    if (!unanswered) return undefined;
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [unanswered]);

  // A row that left the page under the focus — the magnet gone from the account — hands the
  // focus to the heading; a focus that went elsewhere meanwhile has let go of the row already.
  useLayoutEffect(() => {
    if (held.current !== null && !held.current.isConnected) heading.current?.focus();
  });

  const magnets = newestFirst(read.magnets ?? []);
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
              <Title ref={heading} size="4" render={<h1 id={headingId} tabIndex={-1} />}>
                {SERVICE}
              </Title>
              <Text size="s" tone="muted" trim={false} render={<p role="status" />}>
                {unanswered && slow ? `Asking ${SERVICE}…` : stateOf(read)}
              </Text>
            </Stack>
            {GROUPS.map(({ stage, title }) => {
              const group = magnets.filter((magnet) => magnet.stage === stage);
              return (
                group.length > 0 && (
                  <MagnetGroup key={stage} title={title} count={group.length}>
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
                  </MagnetGroup>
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

interface MagnetGroupProps {
  readonly title: string;
  readonly count: number;
  readonly children: readonly ReactNode[];
}

function MagnetGroup({ title, count, children }: MagnetGroupProps): ReactNode {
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
        {title} {formatCount(count)}
      </Text>
      <Stack ref={list} rowGap="s" hPadding={[0, 0]} render={<ul aria-labelledby={titleId} />}>
        {all ? children : children.slice(0, FIRST_DRAWN)}
      </Stack>
      {!all && count > FIRST_DRAWN && (
        <Stack hAlign="center">
          <Button
            size="s"
            variant="flat"
            onClick={() => {
              flushSync(() => {
                setAll(true);
              });
              // The button leaves under its own press: the focus goes on where it stood.
              const next = list.current?.children[FIRST_DRAWN];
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
