import { type ReactNode, type Ref, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/cn.ts';
import {
  ACTION_BESIDE_FILTERS,
  DESTRUCTIVE_TEXT_BUTTON,
  FOCUS_RING,
  ICON_BUTTON,
  TEXT_BUTTON,
  WORD_BESIDE_FILTERS,
} from './button-styles.ts';
import { useGridTabIndex } from './in-grid.ts';
import { useOnePress } from './one-press.ts';

export interface ConfirmButtonHandle {
  // One press from elsewhere — a double click on the row the button is in. It takes the focus,
  // and asks, or does what needs no asking. It never answers a question already asked.
  press(): void;
  // The focus alone, for a button that arrives where another control just left.
  focus(): void;
}

interface Shared {
  // The word the button turns into while it waits for the second press. Undefined: there is
  // nothing to ask, and the first press does it.
  readonly confirmLabel: string | undefined;
  readonly onConfirm: () => void;
  readonly children: ReactNode;
  readonly ref?: Ref<ConfirmButtonHandle>;
  // The second press throws something away: it asks in the colour of what cannot be undone.
  readonly destructive?: boolean;
}

// An icon, named by its label; or a word beside other text buttons, named by that word, its
// children, and as wide as its question, so that it asks in place.
type ConfirmButtonProps = Shared &
  (
    | {
        readonly shape?: 'icon';
        readonly label: string;
      }
    | {
        readonly shape: 'word';
        readonly children: string;
        // Said at rest: while it asks, the keys do not answer.
        readonly shortcut?: string;
        // Before either word, so that the box stays as wide; with it, no ground until it asks. In
        // a narrow column it stands for the word, which is its tooltip, and the question opens it.
        readonly icon?: { readonly drawn: ReactNode; readonly tooltip: string };
      }
  );

// A button for what must not happen by a slip. The first press turns it, in place, into the
// word of what it is about to do; the second does it. It goes back when the focus leaves it or the
// window loses the activation, and never by itself: a slow reader keeps the question (#528). It is
// one element all along, so the focus stays on it.
//
// A press is one press however it is repeated, or one gesture would ask and answer itself:
// - the later clicks of a burst do nothing while the button asks, whoever saw the burst begin:
//   the button grows when it asks, and may grow under a pointer that was double-clicking
//   beside it. When it does not ask, they do nothing if this button saw the click before
//   them, a moment ago: a click that says it is the second, on a button that saw no first,
//   is the next press of someone clearing a list whose rows slide under the pointer;
// - the repeats of Enter held down do nothing. Of Enter alone: a held Tab must walk on.
export function ConfirmButton(props: ConfirmButtonProps): ReactNode {
  const { confirmLabel, onConfirm, children, ref } = props;
  const label = props.shape === 'word' ? undefined : props.label;
  const icon = props.shape === 'word' ? props.icon : undefined;
  const destructive = props.destructive === true;
  const tooltip =
    props.shape === 'word'
      ? props.shortcut === undefined
        ? icon?.tooltip
        : `${props.children} (${props.shortcut})`
      : props.label;
  const [armed, setArmed] = useState(false);
  // Nothing left to ask — the download finished under an armed "Delete": the question goes.
  if (armed && confirmLabel === undefined) setArmed(false);
  const asking = armed && confirmLabel !== undefined;
  const element = useRef<HTMLButtonElement>(null);
  const press = useOnePress();
  const tabIndex = useGridTabIndex();

  useImperativeHandle(
    ref,
    () => ({
      press: () => {
        element.current?.focus();
        if (!asking) element.current?.click();
      },
      focus: () => {
        element.current?.focus();
      },
    }),
    [asking],
  );

  return (
    <button
      type="button"
      ref={element}
      tabIndex={tabIndex}
      aria-label={asking ? undefined : label}
      title={asking ? undefined : tooltip}
      className={
        label === undefined
          ? asking && destructive
            ? DESTRUCTIVE_TEXT_BUTTON
            : icon === undefined || asking
              ? cn(
                  TEXT_BUTTON,
                  // Its ground at once: in a narrow column it covers what is under the question.
                  icon !== undefined && 'gap-1.5 transition-none! @max-[45rem]:pl-2',
                )
              : ACTION_BESIDE_FILTERS
          : asking
            ? cn(
                'h-8 shrink-0 rounded-lg px-2.5 text-sm font-semibold tabular-nums',
                destructive
                  ? 'bg-destructive text-destructive-foreground'
                  : 'bg-tonal text-foreground',
                FOCUS_RING,
              )
            : ICON_BUTTON
      }
      onKeyDown={press.onKeyDown}
      onClick={(event) => {
        const repeated = press.sawTheOneBefore(event);
        if (event.detail > 1 && (asking || repeated)) return;
        if (confirmLabel !== undefined && !armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
      onBlur={() => {
        setArmed(false);
      }}
    >
      {icon?.drawn}
      {label === undefined ? (
        // Both words in one cell, the one not said hidden: the box is the wider of the two from
        // the start, and the question takes no room the word did not have. Its figures are of one
        // width, so that a count that changes does not move the box.
        <span
          className={cn(
            'grid tabular-nums',
            // Beside an icon both begin where it ends, or the shorter one would stand away from it.
            icon === undefined ? 'justify-items-center' : 'justify-items-start',
            icon !== undefined && !asking && WORD_BESIDE_FILTERS,
          )}
        >
          <span
            aria-hidden={asking || undefined}
            className={cn('col-start-1 row-start-1', asking && 'invisible')}
          >
            {children}
          </span>
          {confirmLabel !== undefined && (
            <span
              aria-hidden={!asking || undefined}
              className={cn('col-start-1 row-start-1 font-semibold', !asking && 'invisible')}
            >
              {confirmLabel}
            </span>
          )}
        </span>
      ) : asking ? (
        confirmLabel
      ) : (
        children
      )}
    </button>
  );
}
