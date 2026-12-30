import { type HostLimit, SERVICE_NAME } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Button, SROnly, Stack, Text, Title } from '@viraui/react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { type Trail, useStillRows, type View } from '@/app/still-rows.ts';
import { useFocusHandedOn } from '@/components/focus-handed-on.ts';
import { InGrid } from '@/components/in-grid.ts';
import { useOnePress } from '@/components/one-press.ts';
import { useSpins } from '@/components/press-spins.ts';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { ActionBar, type SelectionBarHandle } from '@/features/downloads/action-bar.tsx';
import { actionLabel } from '@/features/downloads/bar-actions.ts';
import { copyNames } from '@/features/downloads/copied-names.ts';
import { chooseTorrents } from '@/features/downloads/torrents.ts';
import { isPressAround, useRowGrid } from '@/features/downloads/use-row-grid.ts';
import { useSelection } from '@/features/downloads/use-selection.ts';
import { formatCount } from '@/lib/format.ts';
import { keptMessage } from '@/lib/messages.ts';
import {
  type AccountAction,
  accountActions,
  type AccountItem,
  accountRow,
  countOn,
  deleteQuestion,
  doneSentence,
  linkKey,
  magnetKey,
  NOT_ASKED,
  type OnAccount,
  refusedSentence,
  together,
} from './account-actions.ts';
import { limitLine, nearestItsEndFirst, premiumLine } from './account-left.ts';
import { AccountMagnetRow } from './account-magnet-row.tsx';
import { SaveLinks } from './save-links.tsx';
import { nameOf } from './saved-link-line.ts';
import { SavedLinkRow } from './saved-link-row.tsx';
import { useAccountLeft } from './use-account-left.ts';
import { type AccountRead, useAccountMagnets } from './use-account-magnets.ts';
import { useHeldFocus } from './use-held-focus.ts';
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

// Nothing narrows the page.
const VIEW: View = [];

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
  // The .torrent files chosen here, which go to the list as those dropped do.
  readonly onAddTorrents: (files: readonly File[]) => Promise<void>;
  readonly tell: (text: string) => void;
  // Said by the region that says what happens in the list, for what the page draws nothing of.
  readonly say: (text: string) => void;
  // Told how many rows are selected, after each gesture that selects or lets go.
  readonly onGesture: (count: number) => void;
  readonly onCopied: (lines: number) => void;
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
  onAddTorrents,
  tell,
  say,
  onGesture,
  onCopied,
}: AccountPageProps): ReactNode {
  const { read, busy, take, remove, restart } = useAccountMagnets(again);
  const { left, asking } = useAccountLeft(again, read);
  const saved = useSavedLinks(again, read, say);
  const { take: takeLinks, remove: removeLinks } = saved;
  const [saving, setSaving] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const addPress = useOnePress();
  const [adding, setAdding] = useState(false);
  const addSpins = useSpins(adding);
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

  // The groups whose rows past the first are drawn too.
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const { magnets } = read;
  const { links, taken } = saved;
  const groups = useMemo(() => {
    if (!drawn) return [];
    const byDate = newestFirst(magnets ?? [], ({ addedAt }) => addedAt).map(
      (magnet): AccountItem => ({
        key: magnetKey(magnet.id),
        listed: inList.has(magnet.id),
        magnet,
      }),
    );
    return [
      ...GROUPS.map(({ stage, title }) => ({
        title,
        items: byDate.filter(({ magnet }) => magnet?.stage === stage),
      })),
      {
        title: 'Saved links',
        items: newestFirst(links ?? [], ({ savedAt }) => savedAt).map((each): AccountItem => ({
          key: linkKey(each.link),
          listed: linksInList.has(each.link) || taken.has(each.link),
          saved: each,
        })),
      },
    ]
      .filter(({ items }) => items.length > 0)
      .map(({ title, items }) => ({
        title,
        count: items.length,
        items: whole.has(title) ? items : items.slice(0, FIRST_DRAWN),
      }));
  }, [drawn, magnets, inList, links, linksInList, taken, whole]);

  // Only what is drawn is selected: nothing unseen is acted on.
  const rows = useMemo(() => groups.flatMap(({ items }) => items.map(accountRow)), [groups]);
  const selection = useSelection(rows, onGesture);
  const { selected } = selection;
  const selecting = selected.size > 0;
  const chosen = groups.flatMap(({ items }) => items.filter(({ key }) => selected.has(key)));
  const [acting, setActing] = useState(false);
  // Without the rows a press of their own is on its way for, or answered and not seen done yet. The
  // bar's own are on their way too, and stay in its words until it is answered.
  const actions = accountActions(
    acting
      ? chosen
      : chosen.filter(({ magnet, saved: link }) =>
          magnet === undefined ? !saved.busy.has(link.link) : !busy.has(magnet.id),
        ),
  );
  const bar = useRef<SelectionBarHandle>(null);
  const barHolder = useFocusHandedOn(() => {
    heading.current?.focus();
  });
  const scroller = useRef<HTMLElement>(null);
  const trail = useRef<Trail>([]);
  const lineAbove = useStillRows(selecting, VIEW, trail, scroller);
  const {
    grid,
    isTabStop,
    handlers: gestures,
  } = useRowGrid({
    rows: rows.map(({ key }) => key),
    selection,
    onAskRemove: () => {
      if (actions.kept > 0 && countOn(actions.remove) === 0) tell(keptMessage(actions.kept));
      else bar.current?.askRemove();
    },
    scroller,
  });

  // What was just saved is in the last group, often out of sight (#854). The newest is shown last: it
  // is in sight also when they do not all fit.
  const { arrived } = saved;
  const showArrived = useEffectEvent(() => {
    const keys = groups
      .flatMap(({ items }) => items)
      .filter(({ saved: link }) => link !== undefined && arrived.has(link.link))
      .map(({ key }) => key);
    for (const key of keys.reverse()) {
      grid.current
        ?.querySelector(`[data-row="${CSS.escape(key)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    }
  });
  useEffect(() => {
    showArrived();
  }, [arrived]);

  const ask = useCallback(
    async (action: AccountAction, { magnets, links }: OnAccount) => {
      if (action === 'remove') deleting([...magnets.map(magnetKey), ...links.map(linkKey)]);
      const [ofMagnets, ofLinks] = {
        take: [take, takeLinks] as const,
        restart: [restart, null] as const,
        remove: [remove, removeLinks] as const,
      }[action];
      return together(...(await Promise.all([ofMagnets(magnets), ofLinks?.(links) ?? NOT_ASKED])));
    },
    [take, takeLinks, restart, remove, removeLinks, deleting],
  );
  // A press on a row: what it did is seen there, and why it did not is a notice.
  const askOne = useCallback(
    (action: AccountAction, one: Partial<OnAccount>) => {
      void ask(action, { magnets: [], links: [], ...one }).then(({ why }) => {
        if (why !== null) tell(why);
      });
    },
    [ask, tell],
  );
  const askSelected = (action: AccountAction, named: OnAccount) => {
    setActing(true);
    void ask(action, named).then((outcome) => {
      setActing(false);
      const done = doneSentence(action, outcome.done);
      const refused = refusedSentence(action, outcome);
      if (done !== null) say(done);
      if (refused !== null) tell(refused);
    });
  };
  const act = (action: AccountAction, word: string) => {
    const count = countOn(actions[action]);
    return {
      name: action,
      label: actionLabel(word, count, selected.size),
      count,
      press: () => {
        askSelected(action, actions[action]);
      },
    };
  };
  const names = () =>
    chosen.map(
      ({ magnet, saved: link }) => magnet?.name ?? (link === undefined ? '' : nameOf(link)),
    );

  const onTake = useCallback(
    (id: number) => {
      askOne('take', { magnets: [id] });
    },
    [askOne],
  );
  const onRestart = useCallback(
    (id: number) => {
      askOne('restart', { magnets: [id] });
    },
    [askOne],
  );
  const onDelete = useCallback(
    (id: number) => {
      askOne('remove', { magnets: [id] });
    },
    [askOne],
  );
  const onTakeLink = useCallback(
    (link: string) => {
      askOne('take', { links: [link] });
    },
    [askOne],
  );
  const onDeleteLink = useCallback(
    (link: string) => {
      askOne('remove', { links: [link] });
    },
    [askOne],
  );
  const onShowLink = useCallback(
    (rowKey: string | undefined) => {
      if (rowKey === undefined) onBack();
      else onShow(rowKey);
    },
    [onBack, onShow],
  );

  const limits = left?.limits ?? null;
  return (
    <Stack
      fullWidth
      fullHeight
      hAlign="center"
      render={<section aria-labelledby={headingId} />}
      {...focus}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        if (selecting) selection.none();
        else onBack();
      }}
    >
      {/* Over what scrolls, as the list's filters are: a selection is acted on from any row. */}
      <Stack
        enableContainer
        fullWidth
        maxWidth="48rem"
        hPadding="l"
        vPadding={[0, 'm']}
        rowGap="xs"
      >
        <Stack
          ref={lineAbove}
          className="filters-line"
          direction="row"
          wrap
          vAlign="center"
          columnGap="m"
          rowGap="s"
        >
          {selecting ? (
            <div ref={barHolder} className="contents">
              <SROnly render={<h1 ref={heading} id={headingId} tabIndex={-1} />}>{SERVICE}</SROnly>
              <ActionBar
                ref={bar}
                label={`Selected on ${SERVICE}`}
                total={selected.size}
                acts={[act('take', 'Download'), act('restart', 'Start again')]}
                last={{
                  ...act('remove', 'Delete'),
                  question: deleteQuestion(countOn(actions.remove), actions.kept),
                  destructive: true,
                }}
                busy={acting}
                onSelectNone={selection.none}
                names={names}
                onCopied={onCopied}
              />
            </div>
          ) : (
            <>
              <Title ref={heading} size="4" render={<h1 id={headingId} tabIndex={-1} />}>
                {SERVICE}
              </Title>
              {left !== null && (
                <Text size="s" tone="muted" trim={false} render={<p />}>
                  {premiumLine(left.account)}
                </Text>
              )}
              <Stack className="at-end" direction="row" wrap columnGap="s" rowGap="s">
                <Button
                  size="s"
                  variant="secondary"
                  disabled={adding}
                  loading={addSpins}
                  onKeyDown={addPress.onKeyDown}
                  onClickCapture={addPress.sawTheOneBefore}
                  onClick={(event) => {
                    if (addPress.sawTheOneBefore(event)) return;
                    void chooseTorrents().then((files) => {
                      if (files.length === 0) return;
                      setAdding(true);
                      void onAddTorrents(files).finally(() => {
                        setAdding(false);
                      });
                    });
                  }}
                >
                  Add .torrent files
                </Button>
                <Button
                  ref={saveButton}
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
            </>
          )}
        </Stack>
        <Text size="s" tone="muted" trim={false} render={<p role="status" />}>
          {unanswered && slow ? `Asking ${SERVICE}…` : stateOf(read)}
        </Text>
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
      </Stack>
      <ScrollRoom
        areaRef={scroller}
        className="list-room"
        holds="room-under-notices"
        onPointerDown={(event) => {
          if (isPressAround(event, scroller.current)) selection.none();
        }}
      >
        <Stack hAlign="center">
          <Stack
            ref={grid}
            fullWidth
            maxWidth="48rem"
            hPadding="l"
            vPadding={['xs', 'xl']}
            rowGap="l"
            {...gestures}
            onCopy={(event) => {
              copyNames(event, names(), onCopied);
            }}
          >
            {limits === null && !asking && read.trouble === null && (
              <Text size="s" tone="muted" hPadding="m" trim={false} render={<p />}>
                {SERVICE} did not say what the account has left today. Scia asks again soon.
              </Text>
            )}
            {limits !== null && limits.length > 0 && <LeftToday limits={limits} />}
            {groups.map(({ title, count, items }) => (
              <Group
                key={title}
                title={title}
                count={count}
                drawn={items.length}
                onShowAll={() => {
                  flushSync(() => {
                    setWhole((before) => new Set(before).add(title));
                  });
                }}
              >
                {items.map((item, index) => {
                  const place = {
                    rowKey: item.key,
                    position: index + 1,
                    of: count,
                    tabStop: isTabStop(item.key),
                    selected: selected.has(item.key),
                    anySelected: selecting,
                  };
                  return item.magnet === undefined ? (
                    <SavedLinkRow
                      key={item.key}
                      {...place}
                      saved={item.saved}
                      listed={item.listed}
                      listedAt={linksInList.get(item.saved.link)}
                      busy={saved.busy.has(item.saved.link)}
                      onTake={onTakeLink}
                      onDelete={onDeleteLink}
                      onShow={onShowLink}
                    />
                  ) : (
                    <AccountMagnetRow
                      key={item.key}
                      {...place}
                      magnet={item.magnet}
                      listedAt={inList.get(item.magnet.id)}
                      busy={busy.has(item.magnet.id)}
                      onTake={onTake}
                      onRestart={onRestart}
                      onDelete={onDelete}
                      onShow={onShow}
                    />
                  );
                })}
              </Group>
            ))}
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

function GroupTitle({ id, children }: { readonly id: string; readonly children: string }) {
  return (
    <Text size="s" weight="semibold" tone="muted" hPadding="m" render={<h2 id={id} />}>
      {children}
    </Text>
  );
}

function ShowAll({ count, onPress }: { readonly count: number; readonly onPress: () => void }) {
  return (
    <Stack hAlign="center">
      <Button size="s" variant="flat" onClick={onPress}>
        {`Show all ${formatCount(count)}`}
      </Button>
    </Stack>
  );
}

// What is left today at the hosts with a daily limit: short facts, one after the other on a line.
function LeftToday({ limits }: { readonly limits: readonly HostLimit[] }): ReactNode {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const titleId = useId();
  const sorted = nearestItsEndFirst(limits);
  return (
    <Stack rowGap="s">
      <GroupTitle id={titleId}>Left today</GroupTitle>
      <Stack
        ref={list}
        direction="row"
        wrap
        columnGap="l"
        rowGap="xs"
        hPadding="m"
        render={<ul aria-labelledby={titleId} />}
      >
        {(all ? sorted : sorted.slice(0, LIMITS_DRAWN)).map((limit) => (
          <Stack key={limit.host} render={<li />}>
            <Text size="s" trim={false}>
              {limit.host}{' '}
              <Text tone={limit.left === 0 ? 'danger' : 'muted'}>{limitLine(limit)}</Text>
            </Text>
          </Stack>
        ))}
      </Stack>
      {!all && limits.length > LIMITS_DRAWN && (
        <ShowAll
          count={limits.length}
          onPress={() => {
            flushSync(() => {
              setAll(true);
            });
            // The button leaves under its own press: the focus goes on where it stood.
            const next = list.current?.children[LIMITS_DRAWN];
            if (!(next instanceof HTMLElement)) return;
            next.setAttribute('tabindex', '-1');
            next.focus();
          }}
        />
      )}
    </Stack>
  );
}

interface GroupProps {
  readonly title: string;
  readonly count: number;
  readonly drawn: number;
  // Draws the rest before it returns.
  readonly onShowAll: () => void;
  readonly children: readonly ReactNode[];
}

function Group({ title, count, drawn, onShowAll, children }: GroupProps): ReactNode {
  const list = useRef<HTMLElement>(null);
  const titleId = useId();
  return (
    <Stack rowGap="s">
      <GroupTitle id={titleId}>{`${title} ${formatCount(count)}`}</GroupTitle>
      <InGrid value={true}>
        <Stack
          ref={list}
          role="treegrid"
          aria-labelledby={titleId}
          aria-multiselectable="true"
          rowGap="s"
        >
          {children}
        </Stack>
      </InGrid>
      {drawn < count && (
        <ShowAll
          count={count}
          onPress={() => {
            onShowAll();
            // As above: the first of the rows it drew.
            list.current?.querySelectorAll<HTMLElement>('[role="row"]')[drawn]?.focus();
          }}
        />
      )}
    </Stack>
  );
}
