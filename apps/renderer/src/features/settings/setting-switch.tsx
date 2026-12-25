import { Switch } from '@viraui/react';
import { type ReactNode, useId } from 'react';
import { SettingRow } from './setting-row.tsx';

interface SettingSwitchProps {
  readonly label: string;
  // What turning it on does, in a sentence.
  readonly hint: string;
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
}

// A setting that is on or off: the betas (#82), the links of the clipboard (#128). Its words are
// pressed too.
export function SettingSwitch({ label, hint, value, onChange }: SettingSwitchProps): ReactNode {
  const labelId = useId();
  return (
    <SettingRow render={<label />} label={<span id={labelId}>{label}</span>} hint={hint}>
      <Switch
        className="switch"
        aria-labelledby={labelId}
        checked={value}
        onCheckedChange={onChange}
        // Space turns a switch, as the system's do; Enter, held down, would turn it over and over.
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
      />
    </SettingRow>
  );
}
