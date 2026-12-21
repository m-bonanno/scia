import { ChevronDown } from 'lucide-react';
import type { ReactNode, Ref, SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/cn.ts';
import { FOCUS_RING } from './button-styles.ts';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

interface SelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'value' | 'onChange' | 'children'
> {
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly onChange: (value: string) => void;
  readonly ref?: Ref<HTMLSelectElement>;
}

// A value chosen from ready ones: the system's own menu, which fits a small window and reads its
// value aloud. Its ground and text come from `className`.
export function Select({
  value,
  options,
  onChange,
  className,
  ref,
  ...rest
}: SelectProps): ReactNode {
  return (
    // The system's arrow is not one of the app's icons: the menu draws lucide's, and its text
    // starts where a field's and a text button's do (px-3).
    <div className="relative shrink-0">
      <select
        ref={ref}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(
          'h-8 cursor-pointer appearance-none rounded-lg pr-8 pl-3 text-sm font-medium tabular-nums',
          FOCUS_RING,
          className,
        )}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}
