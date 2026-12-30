import { X } from 'lucide-react';
import { type ReactNode, useCallback, useLayoutEffect, useRef } from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';

interface ClearCompletedProps {
  readonly word: string;
  readonly question: string;
  // What it clears: once that changes, a question asked before is taken back.
  readonly about: string;
  readonly onClear: () => void;
  // It is leaving the page with the focus on it: the focus goes to what is beside it.
  readonly onLeaveFocused: () => void;
}

// Where its question lies over what is beside it, the button keeps the room it had before it asked,
// and a long question, which would go past the end of the line, is moved back by as much: both
// before it is painted.
function keptInLine(asking: HTMLElement | null): (() => void) | undefined {
  const line = asking?.closest('.filters-line');
  if (!asking || !line) return undefined;
  const room = asking.parentElement;
  let back = 0;
  let atRest = 0;
  const observer = new ResizeObserver(() => {
    if (asking.querySelector('[data-tip]')) {
      room?.style.removeProperty('--at-rest');
      atRest = asking.getBoundingClientRect().width;
    } else {
      room?.style.setProperty('--at-rest', `${String(atRest)}px`);
    }
    const end = asking.getBoundingClientRect().right + back;
    back = Math.max(0, end - line.getBoundingClientRect().right);
    asking.style.marginInlineStart = back === 0 ? '' : `-${String(back)}px`;
  });
  observer.observe(asking);
  observer.observe(line);
  return () => {
    observer.disconnect();
  };
}

// The completed downloads it counts off the list, the files kept (#215); a group only once all its files
// are (#214). It asks once more, whatever the count: rows a press takes away together are not
// brought back, and a single row's × is there for one.
export function ClearCompleted({
  word,
  question,
  about,
  onClear,
  onLeaveFocused,
}: ClearCompletedProps): ReactNode {
  // The last one given, read as it leaves: a ref callback made again for a new one would be a
  // leave and a return, and would move the focus from a button still in the page.
  const leave = useRef(onLeaveFocused);
  useLayoutEffect(() => {
    leave.current = onLeaveFocused;
  });
  // Read as the button leaves, before it is taken out of the page: a focus that went elsewhere
  // meanwhile is not moved.
  const holder = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) return undefined;
    return () => {
      if (node.contains(document.activeElement)) leave.current();
    };
  }, []);
  return (
    <span ref={holder} className="contents clears">
      <span className="contents clear-completed">
        <span ref={keptInLine} className="contents asks-over">
          <ConfirmButton
            shape="word"
            icon={{ drawn: <X aria-hidden="true" />, tooltip: word }}
            about={about}
            confirmLabel={question}
            onConfirm={onClear}
          >
            {word}
          </ConfirmButton>
        </span>
      </span>
    </span>
  );
}
