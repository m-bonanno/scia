import { Stack, Textfield } from '@viraui/react';
import { Search, X } from 'lucide-react';
import {
  type FocusEvent,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { IconButton } from '@/components/icon-button.tsx';
import { isWindowBlur } from '@/components/window-blur.ts';

export interface SearchFieldHandle {
  // Ctrl/Cmd+F, and the empty list's "Clear search": open, focused, its text selected.
  open(): void;
  // The focus leaves something in its line, or in the chips under it. The empty field folds once it
  // is out of both: folding moves what is beside it and under it, which may be under a press (#545).
  lineBlurred(event: FocusEvent<HTMLElement>): void;
  // The focus left the line with what held it, which React draws without a blur.
  fold(): void;
}

interface SearchFieldProps {
  // The app's, so that an add can empty it.
  readonly text: string;
  readonly onText: (text: string) => void;
  // It gives up some of its width before the line folds.
  readonly flexible?: boolean;
  readonly ref?: Ref<SearchFieldHandle>;
}

type Next = 'input' | 'input-select' | 'button';

// Folded into its icon at rest: the filter row has no room for a field beside the tabs and their
// buttons (#489). It never folds while it holds text, which says why the list is short.
export function SearchField({ text, onText, flexible = false, ref }: SearchFieldProps): ReactNode {
  // The focus is in the field, on its way there, or gone from it to what is in its line.
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // What takes the focus once the field or its button is drawn: the element pressed is gone.
  const next = useRef<Next | null>(null);
  useLayoutEffect(() => {
    const target = next.current;
    if (target === null) return;
    next.current = null;
    if (target === 'button') {
      button.current?.focus();
      return;
    }
    input.current?.focus();
    if (target === 'input-select') input.current?.select();
  });
  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        setOpen(true);
        if (input.current === null) {
          next.current = 'input-select';
          return;
        }
        input.current.focus();
        input.current.select();
      },
      lineBlurred: (event) => {
        // The window losing the activation moves no focus, and folds nothing. Nor does the menu of
        // kinds, opened from the line and drawn outside it: React says here how the focus leaves it.
        if (event.currentTarget.contains(event.relatedTarget) || isWindowBlur(event)) return;
        if (event.relatedTarget?.closest('[role="menu"], .filters-line, .site-chips')) return;
        setOpen(false);
      },
      fold: () => {
        setOpen(false);
      },
    }),
    [],
  );

  if (!open && text === '') {
    return (
      <IconButton
        ref={button}
        label="Search downloads"
        shortcut="Ctrl+F"
        onClick={() => {
          next.current = 'input';
          setOpen(true);
        }}
      >
        <Search aria-hidden="true" />
      </IconButton>
    );
  }
  return (
    <Stack
      className="search-room"
      minWidth={flexible ? '7rem' : '12rem'}
      maxWidth="12rem"
      onFocus={() => {
        setOpen(true);
      }}
      // A press beside the text, on the field's own icon, stays in the field.
      onMouseDown={(event) => {
        if (event.target === input.current) return;
        event.preventDefault();
        input.current?.focus();
      }}
    >
      <Textfield
        ref={input}
        // Not a search field of the browser, which draws a second button to empty it.
        role="searchbox"
        fullWidth
        aria-label="Search downloads"
        placeholder="Name or site"
        value={text}
        onChange={(event) => {
          onText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          // Chromium's own Escape on a search field would empty it once more.
          event.preventDefault();
          if (text !== '') {
            onText('');
            return;
          }
          next.current = 'button';
          setOpen(false);
        }}
        startAddon={<Search size={16} aria-hidden="true" />}
        endAddon={
          text !== '' && (
            <IconButton
              label="Clear search"
              // Out of the Tab order: one Tab from the field goes to the list. Escape clears it too.
              tabIndex={-1}
              onClick={() => {
                next.current = 'input';
                onText('');
              }}
            >
              <X aria-hidden="true" />
            </IconButton>
          )
        }
      />
    </Stack>
  );
}
