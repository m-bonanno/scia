import { Select } from '@viraui/react';
import { type ReactNode, useCallback, useId, useRef } from 'react';
import { SettingRow } from './setting-row.tsx';

export interface SettingOption {
  readonly value: string;
  readonly label: string;
}

interface SettingSelectProps {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly options: readonly SettingOption[];
  readonly onChange: (value: string) => void;
}

// A setting chosen from ready values: nothing to type, so nothing to get wrong.
export function SettingSelect({
  label,
  hint,
  value,
  options,
  onChange,
}: SettingSelectProps): ReactNode {
  const labelId = useId();
  // The list opens inside the sheet: beside it, it would be drawn behind.
  const sheet = useRef<HTMLElement>(null);
  const inSheet = useCallback((trigger: HTMLElement | null) => {
    sheet.current = trigger?.closest<HTMLElement>('[role="dialog"]') ?? null;
  }, []);
  return (
    <SettingRow label={<span id={labelId}>{label}</span>} hint={hint}>
      <Select
        ref={inSheet}
        aria-labelledby={labelId}
        container={sheet}
        alignListWithTrigger={false}
        items={options}
        value={value}
        onValueChange={(chosen) => {
          if (chosen !== null) onChange(chosen);
        }}
      >
        {options.map((option) => (
          <Select.Option key={option.value} value={option.value}>
            {option.label}
          </Select.Option>
        ))}
      </Select>
    </SettingRow>
  );
}
