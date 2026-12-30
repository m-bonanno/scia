import { Toolbar } from '@base-ui/react/toolbar';
import { Button } from '@viraui/react';
import { type ReactNode, type Ref, useId, useImperativeHandle, useRef, useState } from 'react';
import { useGridTabIndex } from './in-grid.ts';
import { useOnePress } from './one-press.ts';
import { usePressSpins } from './press-spins.ts';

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
  // What the question is about: a change of it takes the question back, and the next press asks again.
  readonly about?: string;
  readonly onConfirm: () => void;
  readonly children: ReactNode;
  readonly ref?: Ref<ConfirmButtonHandle>;
  // What it is on its way to do is not known to be done yet: it does nothing, and keeps the focus.
  readonly busy?: boolean;
  // The id of what it acts on, drawn elsewhere, said after its own name.
  readonly of?: string;
  // The ids of what describes it, drawn elsewhere: why it failed, among them.
  readonly describedBy?: string | undefined;
  // The second press throws something away: it asks in the colour of what cannot be undone.
  readonly destructive?: boolean;
  // One of a toolbar's buttons: the toolbar's arrows reach it, and Tab stops once for them all. The
  // toolbar turns away the repeats of Space, at each of which Base UI would press: held, it would
  // ask and answer.
  readonly inToolbar?: boolean;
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
// word of what it is about to do; the second does it. It goes back at Escape, when the focus leaves it
// or the window loses the activation, and never by itself: a slow reader keeps the question (#528). It is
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
  const [about, setAbout] = useState(props.about);
  if (about !== props.about) {
    setAbout(props.about);
    setArmed(false);
  }
  // Nothing left to ask — the download finished under an armed "Delete": the question goes.
  if (armed && confirmLabel === undefined) setArmed(false);
  const asking = armed && confirmLabel !== undefined;
  const element = useRef<HTMLButtonElement>(null);
  const id = useId();
  const press = useOnePress();
  // The Escape that answered is still down: its repeats are the same press.
  const escaping = useRef(false);
  const { spins, pressed } = usePressSpins(props.busy === true);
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

  const button = (
    <Button
      ref={element}
      size="s"
      variant={
        asking && props.destructive === true
          ? 'destructive'
          : asking || (word && icon === undefined)
            ? 'secondary'
            : 'flat'
      }
      className={!asking && icon ? 'folds' : undefined}
      // A toolbar gives its buttons their own, which this would undo.
      {...(props.inToolbar !== true && { tabIndex })}
      addon={word ? icon?.drawn : asking ? undefined : children}
      aria-label={asking ? undefined : label}
      {...(props.of !== undefined && { id, 'aria-labelledby': `${id} ${props.of}` })}
      aria-describedby={props.describedBy}
      {...(props.busy === true && { disabled: true, focusableWhenDisabled: true })}
      loading={spins}
      aria-keyshortcuts={asking ? undefined : shortcut}
      data-tip={asking ? undefined : tooltip}
      onKeyDown={(event) => {
        press.onKeyDown(event);
        if (event.key !== 'Escape') return;
        escaping.current = asking || (event.repeat && escaping.current);
        if (!escaping.current) return;
        // The answer is no, and the key is spent: Settings stays open, the selection as it was.
        event.preventDefault();
        event.stopPropagation();
        setArmed(false);
      }}
      onClick={(event) => {
        const repeated = press.sawTheOneBefore(event);
        if (event.detail > 1 && (asking || repeated)) return;
        if (confirmLabel !== undefined && !armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        pressed();
        onConfirm();
      }}
      onBlur={() => {
        setArmed(false);
      }}
    >
      {word
        ? [children, confirmLabel].map(
            (said, index) =>
              said !== undefined && (
                <span
                  key={index}
                  aria-hidden={asking !== (index === 1) || undefined}
                  className={icon === undefined ? 'word' : 'word beside-icon'}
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
  // The toolbar's own attributes win over the button's.
  return props.inToolbar === true ? (
    <Toolbar.Button disabled={props.busy === true} render={button} />
  ) : (
    button
  );
}
