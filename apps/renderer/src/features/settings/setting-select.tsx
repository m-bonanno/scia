import { type ReactNode, useId } from 'react';
import { Select, type SelectOption } from '@/components/select.tsx';

export type SettingOption = SelectOption;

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
  const id = useId();
  const hintId = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium">
          {label}
        </label>
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      </div>
      <Select
        id={id}
        aria-describedby={hintId}
        value={value}
        options={options}
        onChange={onChange}
        className="bg-tonal text-foreground"
      />
    </div>
  );
}
