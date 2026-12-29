import { WindowClose } from '@scia/contracts/bridge';
import type { ReactNode } from 'react';
import { SettingSelect } from './setting-select.tsx';

const OPTIONS: readonly { readonly value: WindowClose; readonly label: string }[] = [
  { value: WindowClose.Ask, label: 'Ask me' },
  { value: WindowClose.Minimize, label: 'Minimize' },
  { value: WindowClose.Tray, label: 'Keep in the tray' },
  { value: WindowClose.Quit, label: 'Quit Scia' },
];

interface CloseChoiceProps {
  readonly value: WindowClose;
  readonly onChange: (value: WindowClose) => void;
}

export function CloseChoice({ value, onChange }: CloseChoiceProps): ReactNode {
  return (
    <SettingSelect
      label="Closing the window"
      hint="Downloads stop only if Scia quits."
      value={value}
      options={OPTIONS}
      onChange={(chosen) => {
        const known = OPTIONS.find((option) => option.value === chosen);
        if (known !== undefined) onChange(known.value);
      }}
    />
  );
}
