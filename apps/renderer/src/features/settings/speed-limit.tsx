import type { ReactNode } from 'react';
import { limitOfValue, limitOptions, limitValue } from '@/lib/speed-limits.ts';
import { SettingSelect } from './setting-select.tsx';

interface SpeedLimitProps {
  // Bytes per second, for all downloads together; null for none.
  readonly value: number | null;
  readonly onChange: (value: number | null) => void;
}

export function SpeedLimit({ value, onChange }: SpeedLimitProps): ReactNode {
  return (
    <SettingSelect
      label="Speed limit"
      hint="For all downloads together."
      value={limitValue(value)}
      options={limitOptions(value)}
      onChange={(chosen) => {
        onChange(limitOfValue(chosen));
      }}
    />
  );
}
