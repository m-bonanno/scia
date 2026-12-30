import { Field } from '@base-ui/react/field';
import { Stack, type StackProps, Text } from '@viraui/react';
import type { ReactNode } from 'react';

interface SettingRowProps extends Pick<StackProps, 'render'> {
  // The setting's name: a `label` for a field, else a text its control is named by.
  readonly label: ReactNode;
  // What it does, in a sentence. It describes the control.
  readonly hint?: string;
  // What stands under the name in place of the hint, and describes nothing by itself.
  readonly below?: ReactNode;
  // Puts the control under the words where there is no room beside them: for words that are a
  // sentence, and a control that is a word.
  readonly wraps?: boolean;
  readonly children: ReactNode;
}

// A setting: its name and what it does on the left, its control on the right.
export function SettingRow({
  label,
  hint,
  below,
  wraps = false,
  render,
  children,
}: SettingRowProps): ReactNode {
  return (
    <Field.Root
      render={
        <Stack
          {...(render === undefined ? {} : { render })}
          direction="row"
          hAlign="space-between"
          vAlign="center"
          columnGap="m"
          {...(wraps ? { wrap: true, rowGap: 's' } : {})}
        />
      }
    >
      <Stack rowGap="s" minWidth="0" className={wraps ? 'row-words' : undefined}>
        <Text size="s" weight="semibold">
          {label}
        </Text>
        {hint !== undefined && (
          <Field.Description render={<Text size="s" tone="muted" render={<span />} />}>
            {hint}
          </Field.Description>
        )}
        {below}
      </Stack>
      {children}
    </Field.Root>
  );
}
