import { Button } from '@viraui/react';
import { type ReactNode, type Ref, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/cn.ts';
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
        // a tight line it stands for the word, which is its tooltip, and the question opens it.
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
  const word = props.shape === 'word';
  const label = word ? undefined : props.label;
  const icon = word ? props.icon : undefined;
  const shortcut = word ? props.shortcut : undefined;
  const tooltip =
    props.shape === 'word' && props.shortcut !== undefined
      ? `${props.children} (${props.shortcut})`
      : (label ?? icon?.tooltip);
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

  // In a tight line only its icon is left of it, a square as an icon button is, until it asks.
  const folds = icon !== undefined && !asking;

  return (
    <Button
      ref={element}
      size="s"
      variant={asking || (word && icon === undefined) ? 'secondary' : 'flat'}
      // Its figures are of one width, so that a count that changes does not move the box.
      className={cn(
        'tabular-nums',
        asking &&
          (props.destructive === true ? 'destructive-fill' : icon !== undefined && 'solid-fill'),
        folds && 'tight:gap-0 tight:px-2',
      )}
      tabIndex={tabIndex}
      addon={word ? icon?.drawn : asking ? undefined : children}
      aria-label={asking ? undefined : label}
      aria-keyshortcuts={asking ? undefined : shortcut}
      data-tip={asking ? undefined : tooltip}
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
      {word
        ? // Both words in one cell, the one not said hidden: the box is the wider of the two from the
          // start, and the question takes no room the word did not have. Beside an icon both begin
          // where it ends, or the shorter one would stand away from it.
          [children, confirmLabel].map(
            (said, index) =>
              said !== undefined && (
                <span
                  key={index}
                  aria-hidden={asking !== (index === 1) || undefined}
                  className={cn(
                    'col-start-1 row-start-1',
                    icon !== undefined && 'justify-self-start',
                    asking !== (index === 1) && 'invisible',
                    folds && 'tight:sr-only',
                  )}
                >
                  {said}
                </span>
              ),
          )
        : asking
          ? confirmLabel
          : undefined}
    </Button>
  );
}
