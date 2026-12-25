import { Field } from '@base-ui/react/field';
import { Checkbox, Stack } from '@viraui/react';
import { type ReactNode, useId } from 'react';
import { useGridTabIndex } from './in-grid.ts';

interface CheckBoxProps {
  readonly checked: boolean;
  // Some of what it stands for is ticked, and some is not: neither ticked nor unticked.
  readonly mixed?: boolean;
  // What it stands for cannot change now: it says so, and its presses do nothing.
  readonly held?: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
}

// A box to tick and, beside it, the words that name it: the whole line is pressed, and is what a
// box reached by the arrows is scrolled into sight with (`data-line`). The words are not the box's
// own `label`, which neither cuts a long name nor reaches the end of the line.
export function CheckBox({
  checked,
  mixed = false,
  held = false,
  onChange,
  children,
}: CheckBoxProps): ReactNode {
  const words = useId();
  // Not a native input: without a number it would leave the Tab order everywhere.
  const tabIndex = useGridTabIndex() ?? 0;
  return (
    <Stack
      render={<label data-line="" />}
      direction="row"
      columnGap="s"
      vAlign="center"
      vPadding="xs"
    >
      <Field.Root>
        <Checkbox
          className="check-box"
          aria-labelledby={words}
          tabIndex={tabIndex}
          checked={checked}
          indeterminate={mixed}
          readOnly={held}
          aria-disabled={held ? true : undefined}
          onCheckedChange={onChange}
        />
      </Field.Root>
      <Stack
        id={words}
        direction="row"
        columnGap="s"
        vAlign="center"
        hAlign="space-between"
        fullWidth
        minWidth="0"
      >
        {children}
      </Stack>
    </Stack>
  );
}
