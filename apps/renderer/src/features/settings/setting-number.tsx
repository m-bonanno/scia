import { NumberField } from '@viraui/react';
import { type ReactNode, useId, useState } from 'react';
import { SettingRow } from './setting-row.tsx';

interface SettingNumberProps {
  readonly label: string;
  readonly hint: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  // Settles once the page learned what the engine kept.
  readonly onChange: (value: number) => Promise<void>;
}

const WHOLE = { maximumFractionDigits: 0 };

// A setting that is a number, typed or moved by one.
export function SettingNumber({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: SettingNumberProps): ReactNode {
  const id = useId();
  // What the person made of it, until the engine answers; undefined shows what the engine has.
  const [draft, setDraft] = useState<number | null>();
  return (
    <SettingRow label={<label htmlFor={id}>{label}</label>} hint={hint}>
      <NumberField
        id={id}
        fitContent
        format={WHOLE}
        min={min}
        max={max}
        value={draft === undefined ? value : draft}
        onValueChange={setDraft}
        onValueCommitted={(kept) => {
          // Left empty, it takes back the number it had.
          if (kept === null || kept === value) {
            setDraft(undefined);
            return;
          }
          void onChange(kept).then(() => {
            setDraft((now) => (now === kept ? undefined : now));
          });
        }}
      />
    </SettingRow>
  );
}
