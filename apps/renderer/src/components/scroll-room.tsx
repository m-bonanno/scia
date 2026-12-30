import { ScrollArea } from '@viraui/react';
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react';

interface ScrollRoomProps extends ComponentProps<typeof ScrollArea> {
  // What scrolls, which ViraUI keeps inside: its one child holds the children.
  readonly areaRef?: Ref<HTMLElement | null>;
  // A class for what the area holds, which is Scia's; the area itself is ViraUI's.
  readonly holds?: string;
  // A row, as wide as what it holds: it scrolls to its sides, and fades where there is more of it.
  readonly sideways?: boolean;
}

// ViraUI's scroll area as every area of Scia scrolls: nothing fades at its edges, but a row's, and
// at its end the wheel goes on to the area around it.
export function ScrollRoom({
  areaRef,
  holds,
  sideways = false,
  children,
  ...props
}: ScrollRoomProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const areaOf = () => root.current?.querySelector<HTMLElement>(':scope > :first-child') ?? null;
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(areaRef, areaOf, []);
  // ViraUI makes it a Tab stop, and a press on it takes the focus. Without a `tabindex` Chromium
  // makes it one only where nothing inside takes the focus.
  useLayoutEffect(() => {
    const area = areaOf();
    if (area === null) return undefined;
    const leave = () => {
      if (area.hasAttribute('tabindex')) area.removeAttribute('tabindex');
    };
    leave();
    const observer = new MutationObserver(leave);
    observer.observe(area, { attributeFilter: ['tabindex'] });
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <ScrollArea
      ref={root}
      fadeContent={sideways}
      scrollbarSize={sideways ? 's' : 'l'}
      overscrollBehavior="auto"
      {...props}
    >
      {/* ViraUI's own would grow as wide as a name that is cut short, and leave behind the words for a
          screen reader alone: reading them moved the whole area out of its place (#564). */}
      <div
        className={holds}
        style={{
          position: 'relative',
          ...(sideways ? { width: 'max-content' } : { contain: 'inline-size' }),
        }}
      >
        {children}
      </div>
    </ScrollArea>
  );
}
