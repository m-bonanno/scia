import { Toast } from '@viraui/react';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useFocusHandedOn } from '@/components/focus-handed-on.ts';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { NOTICE_MS } from './notice-limits.ts';
import type { NoticesManager } from './use-notices.tsx';

interface NoticesProps {
  readonly manager: NoticesManager;
  // Told how much of the window's bottom the notices take, whenever that changes, and 0 once they
  // are gone: the page leaves as much room under what scrolls beneath them (#143).
  readonly onHeight: (px: number) => void;
  // Where the focus goes when the last notice leaves with it.
  readonly home: () => HTMLElement | null;
  // Where the notices are drawn instead of the page: an open modal dialog, which leaves
  // everything outside it out of reach.
  readonly layer?: HTMLElement | null;
}

// The notices at the bottom of the window: what went wrong, said once, for a few seconds.
export function Notices({ manager, ...shown }: NoticesProps): ReactNode {
  return (
    <Toast.Provider toastManager={manager} timeout={NOTICE_MS}>
      <Shown {...shown} />
    </Toast.Provider>
  );
}

function Shown({ onHeight, home, layer = null }: Omit<NoticesProps, 'manager'>): ReactNode {
  const { toasts } = Toast.useToastManager();
  const viewport = useRef<HTMLDivElement>(null);
  // ViraUI hands the focus to the next notice; of the last one it leaves it on nothing.
  const leaving = useFocusHandedOn(() => {
    home()?.focus();
  });

  // The newest is in front of the others, which it covers while nobody holds them.
  const front = toasts.find((toast) => toast.transitionStatus !== 'ending');
  const isShown = front !== undefined;
  const tall = front?.height;
  useLayoutEffect(() => {
    if (!isShown) {
      onHeight(0);
      return;
    }
    const element = viewport.current;
    // One that just arrived is not measured yet: the room stays as it is until it is, or what is
    // scrolled to its end would jump (#244).
    if (element === null || !tall) return;
    // As far above them as they are from the window's end.
    const margin = Number.parseFloat(getComputedStyle(element).bottom) || 0;
    onHeight(Math.ceil(tall + 2 * margin));
  }, [isShown, tall, layer, onHeight]);

  // One past ViraUI's limit is put out of reach with the focus it holds: the newest, first in the
  // page, takes it.
  useLayoutEffect(() => {
    const beyond = document.activeElement?.closest('[inert]') ?? null;
    if (beyond === null || !viewport.current?.contains(beyond)) return;
    viewport.current.querySelector<HTMLElement>('[role="alertdialog"]')?.focus();
  });

  return (
    <Toast.Portal container={layer ?? undefined}>
      <Toast.Viewport ref={viewport} position="bottom-center">
        {toasts.map((toast) => (
          <Toast.Banner
            key={toast.id}
            ref={leaving}
            toast={toast}
            onKeyDown={(event) => {
              // Escape closes the notice alone, not Settings under it.
              if (event.key === 'Escape') event.stopPropagation();
              // Enter held on Dismiss would press what the focus goes to.
              swallowHeldEnter(event);
            }}
          />
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}
