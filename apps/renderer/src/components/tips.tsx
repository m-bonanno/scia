import { Text, Tooltip } from '@viraui/react';
import { type ReactNode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

// ViraUI's own delay, and the time its documents give the pointer to cross from a control to its
// tip.
const OPENS_AFTER_MS = 600;
const LEAVES_AFTER_MS = 200;

// What carries a tip: `data-tip` holds its words; left empty, the tip is the text itself, or what
// `data-whole` holds, said only when it is cut short.
const CARRIES = '[data-tip]';

function wordsOf(element: Element): string | null {
  if (!element.isConnected) return null;
  const words = element.getAttribute('data-tip');
  if (words !== '') return words;
  if (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight) {
    return null;
  }
  return element.getAttribute('data-whole') ?? element.textContent;
}

// What says the tip of an element: itself, or, of a control the keyboard focused that carries none,
// the texts that name or describe it — a row's name and line, a box's file.
function carriersOf(element: Element): Element[] {
  if (element.matches(CARRIES)) return [element];
  return ['aria-labelledby', 'aria-describedby']
    .flatMap((by) => element.getAttribute(by)?.split(' ') ?? [])
    .flatMap((id) => [
      ...document.querySelectorAll(`[id="${id}"][data-tip=""], [id="${id}"] [data-tip=""]`),
    ])
    .filter((text) => wordsOf(text) !== null);
}

function isOnTip({ clientX, clientY }: PointerEvent): boolean {
  const box = document.querySelector('[role="tooltip"]')?.getBoundingClientRect();
  if (box === undefined) return false;
  return clientX > box.left && clientX < box.right && clientY > box.top && clientY < box.bottom;
}

interface Tip {
  readonly by: Element;
  // One text a line.
  readonly says: string;
}

// The page's one tooltip, over whatever carries a tip. ViraUI's documents give a `Tooltip.Trigger`
// to each control instead: 500 rows are then drawn in almost three times the time (#548).
export function Tips(): ReactNode {
  const [open, setOpen] = useState(false);
  // Kept once closed: it is still drawn while it fades.
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    // What the tip is open on, and what the pointer is on: a control closed by a press opens no
    // tip again until the pointer has left it.
    let shown: Element | null = null;
    // What it stands by, also while it fades.
    let standsBy: Element | null = null;
    let under: Element | 'tip' | null = null;
    // What the keyboard gave the focus to last.
    let reached: Element | null = null;
    let windowLeft = false;
    let timer: number | undefined;
    const hide = () => {
      window.clearTimeout(timer);
      shown = null;
      setOpen(false);
    };
    // At once: with nothing to stand by, it would fade in the corner of the page.
    const erase = () => {
      changes.disconnect();
      setTip(null);
    };
    const say = (of: Element) => {
      const carriers = carriersOf(of);
      const [text] = carriers;
      const says = carriers.map((each) => wordsOf(each)?.replace(/\s+/g, ' ')).join('\n');
      if (text === undefined || says === '') {
        hide();
        erase();
        return;
      }
      // Beside the control, over its text alone, it would lie on the control.
      const by = of.contains(text) ? text : of;
      shown = of;
      standsBy = by;
      changes.observe(document, {
        attributeFilter: ['data-tip'],
        characterData: true,
        childList: true,
        subtree: true,
      });
      setTip((before) => (before?.by === by && before.says === says ? before : { by, says }));
      setOpen(true);
    };
    const show = (of: Element) => {
      window.clearTimeout(timer);
      say(of);
    };
    // The timer is left alone: it may be about to hide this tip, or to open the next.
    const changes = new MutationObserver(() => {
      if (shown !== null) say(shown);
      else if (standsBy?.isConnected === false) erase();
    });

    const listeners = new AbortController();
    const options = { capture: true, passive: true, signal: listeners.signal };
    // As it moves: what comes under a pointer at rest opens nothing.
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType === 'touch' || event.buttons !== 0) return;
        if (!(event.target instanceof Element)) return;
        const on =
          event.target.closest(CARRIES) ?? (shown !== null && isOnTip(event) ? 'tip' : null);
        if (on === under) return;
        under = on;
        window.clearTimeout(timer);
        if (on === shown || on === 'tip') return;
        if (on === null) timer = window.setTimeout(hide, LEAVES_AFTER_MS);
        else if (shown !== null) show(on);
        else timer = window.setTimeout(show, OPENS_AFTER_MS, on);
      },
      options,
    );
    window.addEventListener(
      'pointerout',
      (event) => {
        if (event.relatedTarget !== null) return;
        under = null;
        hide();
      },
      options,
    );
    window.addEventListener('pointerdown', hide, options);
    window.addEventListener('wheel', hide, options);
    // At once: Base UI hears Escape while a tip is open, and keeps the key to itself.
    window.addEventListener(
      'keydown',
      () => {
        windowLeft = false;
        flushSync(hide);
      },
      options,
    );
    window.addEventListener(
      'focusin',
      ({ target }) => {
        if (windowLeft || !(target instanceof Element)) return;
        const byKey = target.matches(':focus-visible');
        reached = byKey ? target : null;
        if (byKey && target.matches(CARRIES)) show(target);
        else hide();
      },
      options,
    );
    // Once the key is let go: an arrow held down walks the rows, and each would open its own. Not
    // after Escape, which sends a tip away.
    window.addEventListener(
      'keyup',
      ({ key }) => {
        if (windowLeft || key === 'Escape' || reached === null) return;
        if (reached !== document.activeElement || reached.matches(CARRIES)) return;
        window.clearTimeout(timer);
        timer = window.setTimeout(show, OPENS_AFTER_MS, reached);
      },
      options,
    );
    window.addEventListener('focusout', hide, options);
    // Not captured: the window's own alone, an element's does not bubble.
    window.addEventListener(
      'blur',
      () => {
        windowLeft = true;
      },
      { signal: listeners.signal },
    );
    return () => {
      listeners.abort();
      hide();
      erase();
    };
  }, []);

  if (tip === null) return null;
  return (
    <Tooltip
      open={open}
      // A press on it is for what it lies over; `isOnTip` keeps it open under the pointer.
      disableHoverablePopup
    >
      <Tooltip.Content
        // A new box for new words: ViraUI's keeps the size it had.
        key={tip.says}
        anchor={tip.by}
        // Beside the sheet it would be drawn behind it.
        container={tip.by.closest<HTMLElement>('[role="dialog"]') ?? undefined}
        positionMethod="fixed"
      >
        {tip.says.split('\n').map((words, index) => (
          <p key={index}>
            <Text size="s" dir="auto">
              {words}
            </Text>
          </p>
        ))}
      </Tooltip.Content>
    </Tooltip>
  );
}
