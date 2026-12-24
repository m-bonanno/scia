import {
  type ReactNode,
  type Ref,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';
import { QUIET_BUTTON, TEXT_BUTTON } from '@/components/button-styles.ts';
import { ConfirmButton, type ConfirmButtonHandle } from '@/components/confirm-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { shortcutProps } from '@/components/shortcut.ts';
import { cn } from '@/lib/cn.ts';
import { formatCount } from '@/lib/format.ts';
import {
  actionLabel,
  type BarActions,
  type ByKind,
  countOfKinds,
  nowLabel,
} from './bar-actions.ts';
import { copyNames } from './copied-names.ts';

export interface SelectionBarHandle {
  // Its Remove takes the focus and asks; it never answers a question already asked.
  askRemove(): void;
}

interface SelectionBarProps {
  readonly actions: BarActions;
  readonly onStart: (ids: readonly string[]) => void;
  readonly onStartNow: (ids: readonly string[]) => void;
  readonly onPause: (ids: readonly string[]) => void;
  readonly onResume: (ids: readonly string[]) => void;
  readonly onRetry: (ids: ByKind) => void;
  readonly onRemove: (ids: ByKind) => void;
  // Undefined outside the desktop app: a browser tab cannot send a file to the trash (#491).
  readonly onTrash: ((ids: readonly string[]) => void) | undefined;
  readonly onSelectNone: () => void;
  // The selected rows' names, one a line, for Ctrl/Cmd+C in the bar.
  readonly names: () => readonly string[];
  readonly onCopied: (lines: number) => void;
  readonly ref?: Ref<SelectionBarHandle>;
}

// In the order drawn: an action that leaves under the focus hands it to the next one present.
const ORDER = ['start', 'startNow', 'pause', 'resume', 'retry', 'trash', 'remove'] as const;
type Action = (typeof ORDER)[number];

function Word({
  label,
  onPress,
}: {
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  const press = useOnePress();
  return (
    <button
      type="button"
      className={cn(TEXT_BUTTON, 'tabular-nums')}
      onKeyDown={press.onKeyDown}
      onClick={(event) => {
        if (!press.sawTheOneBefore(event)) onPress();
      }}
    >
      {label}
    </button>
  );
}

// What can be done to the rows selected, in the filters' place while any is (#411).
export function SelectionBar({
  actions,
  onStart,
  onStartNow,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onTrash,
  onSelectNone,
  names,
  onCopied,
  ref,
}: SelectionBarProps): ReactNode {
  const { total, start, startNow, pause, resume, retry, remove, unfinished, trash } = actions;
  const toolbar = useRef<HTMLDivElement>(null);
  const removeButton = useRef<ConfirmButtonHandle>(null);
  useImperativeHandle(
    ref,
    () => ({
      askRemove: () => {
        removeButton.current?.press();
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
      if (node.contains(document.activeElement)) left.current = node.dataset.holds ?? null;
    };
  }, []);
  useLayoutEffect(() => {
    const action = ORDER.find((each) => each === left.current);
    left.current = null;
    if (action === undefined) return;
    // Remove is always there: "else the one before" is never needed.
    ORDER.slice(ORDER.indexOf(action) + 1)
      .map((next) => toolbar.current?.querySelector<HTMLElement>(`[data-holds="${next}"] button`))
      .find((button) => button !== null && button !== undefined)
      ?.focus();
  });

  // Drawn only while it acts on some of the rows; its label says how many of them.
  const word = (action: Action, label: string, ids: number, onPress: () => void) =>
    ids > 0 && (
      <span className="contents" data-holds={action} ref={holder}>
        <Word label={label} onPress={onPress} />
      </span>
    );
  return (
    <div
      ref={toolbar}
      role="toolbar"
      aria-label="Selected downloads"
      className="flex min-w-80 flex-1 flex-wrap items-center gap-2"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onSelectNone();
        else if (event.key === 'Delete' && !event.repeat) removeButton.current?.press();
      }}
      onCopy={(event) => {
        copyNames(event, names(), onCopied);
      }}
    >
      <span className="text-sm font-medium tabular-nums">{`${formatCount(total)} selected`}</span>
      {word('start', actionLabel('Start', start.length, total), start.length, () => {
        onStart(start);
      })}
      {word('startNow', nowLabel(startNow.count, total), startNow.count, () => {
        onStartNow(startNow.ids);
      })}
      {word('pause', actionLabel('Pause', pause.length, total), pause.length, () => {
        onPause(pause);
      })}
      {word('resume', actionLabel('Resume', resume.length, total), resume.length, () => {
        onResume(resume);
      })}
      {word('retry', actionLabel('Retry', countOfKinds(retry), total), countOfKinds(retry), () => {
        onRetry(retry);
      })}
      {onTrash !== undefined && trash.length > 0 && (
        <span className="contents" data-holds="trash" ref={holder}>
          <ConfirmButton
            shape="word"
            confirmLabel={`Move ${formatCount(trash.length)} to trash`}
            onConfirm={() => {
              onTrash(trash);
            }}
          >
            {actionLabel('Move to trash', trash.length, total)}
          </ConfirmButton>
        </span>
      )}
      <span className="contents" data-holds="remove" ref={holder}>
        {/* Rows a press takes away together are not brought back: it always asks. */}
        <ConfirmButton
          ref={removeButton}
          shape="word"
          shortcut={{ shown: 'Delete', keys: 'Delete' }}
          confirmLabel={
            unfinished > 0
              ? `Delete ${formatCount(unfinished)} unfinished`
              : `Remove ${formatCount(total)}`
          }
          destructive={unfinished > 0}
          onConfirm={() => {
            onRemove(remove);
          }}
        >
          Remove
        </ConfirmButton>
      </span>
      <button
        type="button"
        className={cn(QUIET_BUTTON, 'ml-auto')}
        {...shortcutProps('Select none', { shown: 'Esc', keys: 'Escape' })}
        onClick={onSelectNone}
      >
        Select none
      </button>
    </div>
  );
}
