import { LINK_PLACE_NAME, type LinkPlace } from '@scia/contracts';
import { Stack, Text, ToggleGroup, ToggleTextButton } from '@viraui/react';
import { type ReactNode, type Ref, useCallback, useLayoutEffect, useRef } from 'react';
import { useOnePress } from '@/components/one-press.ts';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { SITE_ICONS } from '@/components/site-icons.ts';
import { formatCount } from '@/lib/format.ts';
import { scrollInSight } from './scroll-in-sight.ts';
import type { SiteChip } from './site-chips.ts';

interface SiteChipsRowProps {
  // In the order drawn.
  readonly chips: readonly SiteChip[];
  readonly on: LinkPlace | null;
  readonly onChange: (site: LinkPlace | null) => void;
  readonly ref?: Ref<HTMLDivElement>;
}

// The sites of the list, one on at a time (#900).
export function SiteChipsRow({ chips, on, onChange, ref }: SiteChipsRowProps): ReactNode {
  const area = useRef<HTMLElement>(null);
  const press = useOnePress();
  // Never `scrollIntoView`, which scrolls the page around the row too.
  const bringIntoSight = (chip: HTMLElement) => {
    const { current } = area;
    if (current === null) return;
    current.scrollLeft = scrollInSight({
      left: chip.offsetLeft,
      width: chip.offsetWidth,
      scroll: current.scrollLeft,
      area: current.clientWidth,
      row: current.scrollWidth,
    });
  };

  // The chip the focus was on as it left, read before it is taken out of the page.
  const left = useRef<string | null>(null);
  const holder = useCallback((chip: HTMLButtonElement | null) => {
    if (chip === null) return undefined;
    return () => {
      if (chip.contains(document.activeElement)) left.current = chip.dataset.place ?? null;
    };
  }, []);
  const chipOf = (place: string) =>
    area.current?.querySelector<HTMLElement>(`[data-place="${place}"]`) ?? null;
  const order: readonly string[] = chips.map(({ place }) => place);
  const drawn = useRef(order);
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = order;
    const gone = left.current;
    left.current = null;
    if (gone !== null) {
      const next = order[Math.min(before.indexOf(gone), order.length - 1)];
      if (next !== undefined) chipOf(next)?.focus();
    }
    // Not as a number changes, nor at a press: a row the person scrolled stays where it is.
    const chipOn = on === null ? null : chipOf(on);
    if (chipOn !== null && before.join() !== order.join()) bringIntoSight(chipOn);
  });

  return (
    <div ref={ref} className="site-chips">
      <ScrollRoom sideways areaRef={area}>
        {/* An area cuts what goes past its edge: the room is for the outline of the focus and the bar. */}
        <Stack hPadding="s" vPadding="s">
          <ToggleGroup
            aria-label="Filter by site"
            value={on === null ? [] : [on]}
            onValueChange={([place]) => {
              onChange(chips.find((chip) => chip.place === place)?.place ?? null);
            }}
            // Held, Enter would turn a chip on and off at each repeat.
            onKeyDown={press.onKeyDown}
            onFocus={({ target }) => {
              if (target.matches(':focus-visible')) bringIntoSight(target);
            }}
          >
            {chips.map(({ place, count }) => {
              const Icon = SITE_ICONS[place];
              return (
                <ToggleTextButton
                  key={place}
                  ref={holder}
                  data-place={place}
                  value={place}
                  size="s"
                  radius="pill"
                  pressedVariant="primary"
                  addon={<Icon aria-hidden="true" />}
                >
                  <Stack direction="row" vAlign="baseline" columnGap="xs" render={<span />}>
                    {LINK_PLACE_NAME[place]}
                    <Text size="s" trim={false} tone={place === on ? 'default' : 'muted'}>
                      {formatCount(count)}
                    </Text>
                  </Stack>
                </ToggleTextButton>
              );
            })}
          </ToggleGroup>
        </Stack>
      </ScrollRoom>
    </div>
  );
}
