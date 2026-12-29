import { type Font, FONTS } from '@scia/contracts/font';
import type { ReactNode } from 'react';
import { SettingSelect } from './setting-select.tsx';

const FONT_NAMES: Readonly<Record<Font, string>> = {
  oxanium: 'Oxanium',
  system: 'System',
  inter: 'Inter',
  'ibm-plex-sans': 'IBM Plex Sans',
};

const OPTIONS = FONTS.map((font) => ({ value: font, label: FONT_NAMES[font] }));

interface FontChoiceProps {
  readonly value: Font;
  readonly onChange: (value: Font) => void;
}

export function FontChoice({ value, onChange }: FontChoiceProps): ReactNode {
  return (
    <SettingSelect
      label="Font"
      hint="System is the one your computer uses."
      value={value}
      options={OPTIONS}
      onChange={(chosen) => {
        const font = FONTS.find((known) => known === chosen);
        if (font !== undefined) onChange(font);
      }}
    />
  );
}
