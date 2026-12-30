import type { ReactNode, Ref } from 'react';
import { formatCount } from '@/lib/format.ts';
import { ActionBar, type SelectionBarHandle } from './action-bar.tsx';
import {
  actionLabel,
  type BarActions,
  type ByKind,
  countOfKinds,
  nowLabel,
} from './bar-actions.ts';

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
  readonly names: () => readonly string[];
  readonly onCopied: (lines: number) => void;
  readonly ref?: Ref<SelectionBarHandle>;
}

// What can be done to the downloads selected, in the filters' place while any is (#411).
export function SelectionBar({
  actions,
  onStart,
  onStartNow,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onTrash,
  ...bar
}: SelectionBarProps): ReactNode {
  const { total, start, startNow, pause, resume, retry, remove, unfinished, trash } = actions;
  // An action on some of the rows: its label says how many of them.
  const act = (name: string, word: string, count: number, press: () => void) => ({
    name,
    label: actionLabel(word, count, total),
    count,
    press,
  });
  return (
    <ActionBar
      {...bar}
      label="Selected downloads"
      total={total}
      acts={[
        act('start', 'Start', start.length, () => {
          onStart(start);
        }),
        {
          name: 'startNow',
          label: nowLabel(startNow.count, total),
          count: startNow.count,
          press: () => {
            onStartNow(startNow.ids);
          },
          seldom: true,
        },
        act('pause', 'Pause', pause.length, () => {
          onPause(pause);
        }),
        act('resume', 'Resume', resume.length, () => {
          onResume(resume);
        }),
        act('retry', 'Retry', countOfKinds(retry), () => {
          onRetry(retry);
        }),
        {
          name: 'trash',
          // Its question says how many: "Move to trash 3" reads as broken English.
          label: 'Move to trash',
          count: onTrash === undefined ? 0 : trash.length,
          press: () => {
            onTrash?.(trash);
          },
          seldom: true,
          question: `Move ${formatCount(trash.length)} to trash`,
        },
      ]}
      // Rows a press takes away together are not brought back: it always asks.
      last={{
        name: 'remove',
        label: 'Remove',
        count: total,
        press: () => {
          onRemove(remove);
        },
        question:
          unfinished > 0
            ? `Delete ${formatCount(unfinished)} unfinished`
            : `Remove ${formatCount(total)}`,
        destructive: unfinished > 0,
      }}
    />
  );
}
