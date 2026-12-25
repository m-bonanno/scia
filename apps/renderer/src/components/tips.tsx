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
  const cut =
    element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
  return cut ? (element.getAttribute('data-whole') ?? element.textContent) : null;
}

function isOnTip({ clientX, clientY }: PointerEvent): boolean {
  const box = document.querySelector('[role="tooltip"]')?.getBoundingClientRect();
  if (box === undefined) return false;
  return clientX > box.left && clientX < box.right && clientY > box.top && clientY < box.bottom;
}

interface Tip {
  readonly of: Element;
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
      const says = wordsOf(of);
      if (says === null) {
        hide();
        erase();
        return;
      }
      shown = of;
      standsBy = of;
      changes.observe(document, {
        attributeFilter: ['data-tip'],
        characterData: true,
        childList: true,
        subtree: true,
      });
      setTip((before) => (before?.of === of && before.says === says ? before : { of, says }));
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
        if (target.matches(CARRIES) && target.matches(':focus-visible')) show(target);
        else hide();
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
        data-tip-box=""
        anchor={tip.of}
        // Beside the sheet it would be drawn behind it.
        container={tip.of.closest<HTMLElement>('[role="dialog"]') ?? undefined}
        positionMethod="fixed"
      >
        <Text size="s">{tip.says}</Text>
      </Tooltip.Content>
    </Tooltip>
  );
}
