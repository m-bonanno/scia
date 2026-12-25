import { LOCALE } from '@scia/contracts/locale';
import { NumberField } from '@viraui/react';
import { type ReactNode, useId, useReducer, useRef, useState } from 'react';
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
  // The changes on their way: until they land, `value` is not what was last asked for.
  const asking = useRef(0);
  const last = useRef<number>(undefined);
  const [, redraw] = useReducer((times: number) => times + 1, 0);
  return (
    <SettingRow label={<label htmlFor={id}>{label}</label>} hint={hint}>
      <NumberField
        id={id}
        // Its two buttons are "Decrement" and "Increment": the group says of what.
        role="group"
        aria-label={label}
        fitContent
        locale={LOCALE}
        format={WHOLE}
        min={min}
        max={max}
        value={draft === undefined ? value : draft}
        onValueChange={setDraft}
        onValueCommitted={(kept) => {
          // Left empty, it takes back the number it had.
          if (kept === null || (kept === value && asking.current === 0)) {
            setDraft(undefined);
            return;
          }
          asking.current += 1;
          last.current = kept;
          void onChange(kept).then(() => {
            asking.current -= 1;
            if (asking.current > 0) return;
            const landed = last.current;
            setDraft((now) => (now === landed ? undefined : now));
          });
        }}
        // Left with a text that is no number, such as a lone dot, nothing is committed, and the text
        // stays until the field is drawn again.
        onBlur={() => {
          setDraft((now) => now ?? undefined);
          redraw();
        }}
      />
    </SettingRow>
  );
}
