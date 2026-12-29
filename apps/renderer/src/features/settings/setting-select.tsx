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
  const room = useRef<HTMLElement>(null);
  const inRoom = useCallback((trigger: HTMLElement | null) => {
    const sheet = trigger?.closest('[role="dialog"]');
    room.current = sheet?.querySelector<HTMLElement>('.menus > *') ?? null;
  }, []);
  return (
    <SettingRow label={<span id={labelId}>{label}</span>} hint={hint}>
      <Select
        ref={inRoom}
        aria-labelledby={labelId}
        container={room}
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
