import { Toolbar } from '@base-ui/react/toolbar';
import { Button, Stack, Text } from '@viraui/react';
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import { ConfirmButton, type ConfirmButtonHandle } from '@/components/confirm-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { usePressSpins } from '@/components/press-spins.ts';
import { formatCount } from '@/lib/format.ts';
import { copyNames } from './copied-names.ts';
import { SeldomMenu } from './seldom-menu.tsx';

export interface SelectionBarHandle {
  // Its last action takes the focus and asks; it never answers a question already asked.
  askRemove(): void;
  // Its first action takes it.
  focus(): void;
}

export interface BarAct {
  readonly name: string;
  readonly label: string;
  // How many of the selected rows it acts on: it is drawn only while it acts on some.
  readonly count: number;
  readonly press: () => void;
  // What it asks before it acts; an action without it acts at the first press.
  readonly question?: string;
  readonly destructive?: boolean;
  // Asked too seldom for a button: it is in the menu after the others.
  readonly seldom?: boolean;
}

interface ActionBarProps {
  // Names the toolbar.
  readonly label: string;
  readonly total: number;
  // In the order drawn: an action that leaves under the focus hands it to the next one present.
  readonly acts: readonly BarAct[];
  // What takes the rows away, after them all: the Delete key asks it, wherever the focus is.
  readonly last: BarAct & { readonly question: string };
  // What was asked is on its way: its actions do nothing, and keep the focus.
  readonly busy?: boolean;
  readonly onSelectNone: () => void;
  // The selected rows' names, one a line, for Ctrl/Cmd+C in the bar.
  readonly names: () => readonly string[];
  readonly onCopied: (lines: number) => void;
  readonly ref?: Ref<SelectionBarHandle>;
}

// What the menu of the seldom actions holds, as the others are held by their names.
const MENU = 'seldom';

// React hands the bar the keys of its menu too, which is drawn elsewhere in the page.
function inAMenu({ currentTarget, target }: KeyboardEvent<HTMLElement>): boolean {
  return target instanceof Node && !currentTarget.contains(target);
}

function Word({
  label,
  busy,
  onPress,
}: {
  readonly label: string;
  readonly busy: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const press = useOnePress();
  const { spins, pressed } = usePressSpins(busy);
  return (
    <Toolbar.Button
      render={<Button size="s" variant="secondary" loading={spins} />}
      aria-disabled={busy ? true : undefined}
      onKeyDown={press.onKeyDown}
      onClickCapture={press.sawTheOneBefore}
      onClick={(event) => {
        if (press.sawTheOneBefore(event) || busy) return;
        pressed();
        onPress();
      }}
    >
      {label}
    </Toolbar.Button>
  );
}

// What can be done to the rows selected (#411): of the list, and of the account's page (#596).
export function ActionBar({
  label,
  total,
  acts,
  last,
  busy = false,
  onSelectNone,
  names,
  onCopied,
  ref,
}: ActionBarProps): ReactNode {
  const toolbar = useRef<HTMLDivElement>(null);
  const lastButton = useRef<ConfirmButtonHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      askRemove: () => {
        lastButton.current?.press();
      },
      focus: () => {
        toolbar.current?.querySelector<HTMLElement>('[data-holds] button')?.focus();
      },
    }),
    [],
  );

  // The action the focus was on as it left, read before it is taken out of the page: a focus that
  // was elsewhere is not moved.
  const left = useRef<string | null>(null);
  const holder = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) return undefined;
    return () => {
      const held = document.activeElement;
      // Its open menu is drawn elsewhere in the page.
      const inMenu =
        node.querySelector('[aria-expanded="true"]') !== null &&
        held instanceof Element &&
        held.closest('[role="menu"]') !== null;
      if (node.contains(held) || inMenu) left.current = node.dataset.holds ?? null;
    };
  }, []);
  const buttons = acts.filter(({ seldom }) => seldom !== true);
  const seldom = acts.filter((act) => act.seldom === true && act.count > 0);
  const order = [...buttons.map(({ name }) => name), last.name, MENU, 'none'];
  useLayoutEffect(() => {
    const action = left.current;
    left.current = null;
    if (action === null) return;
    // "Select none" is always there: "else the one before" is never needed.
    order
      .slice(order.indexOf(action) + 1)
      .map((next) => toolbar.current?.querySelector<HTMLElement>(`[data-holds="${next}"] button`))
      .find((button) => button !== null && button !== undefined)
      ?.focus();
  });

  const drawn = ({ name, count, press, question, destructive, ...act }: BarAct) =>
    count > 0 && (
      <span key={name} className="contents" data-holds={name} ref={holder}>
        {question === undefined ? (
          <Word label={act.label} busy={busy} onPress={press} />
        ) : (
          <ConfirmButton
            inToolbar
            shape="word"
            {...(name === last.name && { ref: lastButton, shortcut: 'Delete' })}
            confirmLabel={question}
            destructive={destructive === true}
            busy={busy}
            onConfirm={press}
          >
            {act.label}
          </ConfirmButton>
        )}
      </span>
    );
  return (
    <Toolbar.Root
      ref={toolbar}
      render={
        <Stack
          direction="row"
          wrap
          vAlign="center"
          columnGap="s"
          rowGap="s"
          minWidth="min(20rem, 100%)"
        />
      }
      aria-label={label}
      // A button presses once, as Space is let go; in a toolbar Base UI presses at each keydown, and
      // so in its menu, which the same Space opened.
      onKeyDownCapture={(event) => {
        if (event.repeat && event.key === ' ') event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (inAMenu(event)) return;
        if (event.key === 'Escape') onSelectNone();
        else if (event.key === 'Delete' && !event.repeat) lastButton.current?.press();
        // Base UI's toolbar walks with the arrows alone.
        else if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const all = [...event.currentTarget.querySelectorAll('button')];
          all.at(event.key === 'Home' ? 0 : -1)?.focus();
        }
      }}
      onCopy={(event) => {
        copyNames(event, names(), onCopied);
      }}
    >
      <Text size="s" weight={500}>
        {`${formatCount(total)} selected`}
      </Text>
      {[...buttons, last].map(drawn)}
      {seldom.length > 0 && (
        <span className="contents" data-holds={MENU} ref={holder}>
          <SeldomMenu acts={seldom} />
        </span>
      )}
      <span className="contents" data-holds="none">
        <Toolbar.Button
          render={<Button size="s" variant="flat" className="at-end" />}
          aria-keyshortcuts="Escape"
          data-tip="Select none (Esc)"
          onClick={onSelectNone}
        >
          Select none
        </Toolbar.Button>
      </span>
    </Toolbar.Root>
  );
}
