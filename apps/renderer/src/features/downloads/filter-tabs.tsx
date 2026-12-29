import { Stack, Text, ToggleTextButton } from '@viraui/react';
import { type ReactNode, type Ref, useImperativeHandle, useRef } from 'react';
import { formatCount } from '@/lib/format.ts';
import { Filter, FILTER_LABELS } from './filters.ts';

export interface FilterTabsHandle {
  // The focus, on the filter in use: for a control beside the tabs that leaves under it.
  focus(): void;
}

interface FilterTabsProps {
  readonly filter: Filter;
  readonly counts: Readonly<Record<Filter, number>>;
  readonly onChange: (filter: Filter) => void;
  readonly ref?: Ref<FilterTabsHandle>;
}

export function FilterTabs({ filter, counts, onChange, ref }: FilterTabsProps): ReactNode {
  const selected = useRef<HTMLButtonElement>(null);
  // Made once: a handle made again at every drawing is let go while React walks the tabs, and a
  // control beside them that leaves in the same drawing would find none.
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        selected.current?.focus();
      },
    }),
    [],
  );
  return (
    <Stack
      direction="row"
      wrap
      vAlign="center"
      columnGap="xs"
      rowGap="xs"
      role="group"
      aria-label="Filter downloads"
    >
      {Object.values(Filter).map((option) => (
        <ToggleTextButton
          key={option}
          ref={option === filter ? selected : undefined}
          size="s"
          pressedVariant="secondary"
          pressed={option === filter}
          onPressedChange={() => {
            onChange(option);
          }}
        >
          <Stack direction="row" vAlign="baseline" columnGap="xs" render={<span />}>
            {FILTER_LABELS[option]}
            <Text size="s" trim={false} tone={option === filter ? 'default' : 'muted'}>
              {formatCount(counts[option])}
            </Text>
          </Stack>
        </ToggleTextButton>
      ))}
    </Stack>
  );
}
