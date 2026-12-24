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
import { FOCUS_RING } from '@/components/button-styles.ts';
import { IconButton } from '@/components/icon-button.tsx';
import { isWindowBlur } from '@/components/window-blur.ts';
import { cn } from '@/lib/cn.ts';

export interface SearchFieldHandle {
  // Ctrl/Cmd+F, and the empty list's "Clear search": open, focused, its text selected.
  open(): void;
}

interface SearchFieldProps {
  // The app's, so that an add can empty it.
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly ref?: Ref<SearchFieldHandle>;
}

type Next = 'input' | 'input-select' | 'button';

// Folded into its icon at rest: the filter row has no room for a field beside the tabs and their
// buttons (#489). It never folds while it holds text, which says why the list is short.
export function SearchField({ text, onText, ref }: SearchFieldProps): ReactNode {
  // The focus is in the field, or on its way there.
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
    }),
    [],
  );

  if (!open && text === '') {
    return (
      <IconButton
        ref={button}
        label="Search downloads"
        shortcut={{ shown: 'Ctrl+F', keys: 'Control+F Meta+F' }}
        onClick={() => {
          next.current = 'input';
          setOpen(true);
        }}
      >
        <Search size={16} aria-hidden="true" />
      </IconButton>
    );
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    // The window losing the activation moves no focus, and folds nothing.
    if (isWindowBlur(event)) return;
    setOpen(false);
  };
  return (
    <div
      className="relative flex min-w-32 items-center"
      onFocus={() => {
        setOpen(true);
      }}
      onBlur={onBlur}
    >
      <Search
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 text-muted-foreground"
      />
      <input
        ref={input}
        type="search"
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
        className={cn(
          'h-8 w-48 min-w-32 rounded-lg border border-border bg-background pr-8 pl-8 text-sm text-foreground placeholder:text-muted-foreground',
          '[&::-webkit-search-cancel-button]:appearance-none',
          FOCUS_RING,
        )}
      />
      {text !== '' && (
        <IconButton
          label="Clear search"
          // Out of the Tab order: one Tab from the field goes to the list. Escape clears it too.
          tabIndex={-1}
          className="absolute right-0"
          onClick={() => {
            next.current = 'input';
            onText('');
          }}
        >
          <X size={16} aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
