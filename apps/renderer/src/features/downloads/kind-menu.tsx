import type { FileKind } from '@scia/core';
import { Funnel } from 'lucide-react';
import { type ReactNode, type Ref, useImperativeHandle, useRef } from 'react';
import { Select } from '@/components/select.tsx';
import { KIND_LABELS, KIND_ORDER } from './narrowing.ts';

export interface KindMenuHandle {
  // For "Show all kinds", which leaves under the focus as the list fills again.
  focus(): void;
}

interface KindMenuProps {
  readonly kind: FileKind | null;
  readonly onChange: (kind: FileKind | null) => void;
  readonly ref?: Ref<KindMenuHandle>;
}

const ALL = 'all';
const OPTIONS = [
  { value: ALL, label: 'All kinds' },
  ...KIND_ORDER.map((kind) => ({ value: kind, label: KIND_LABELS[kind] })),
];

// At rest it is an icon, as the search beside it is: "All kinds" takes the room the line has not
// (#534). A kind chosen is said, in the tab in use's tone: in force.
export function KindMenu({ kind, onChange, ref }: KindMenuProps): ReactNode {
  const select = useRef<HTMLSelectElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => select.current?.focus() }), []);
  return (
    <Select
      ref={select}
      aria-label="Kind"
      value={kind ?? ALL}
      options={OPTIONS}
      {...(kind === null && { icon: <Funnel size={14} />, title: 'All kinds' })}
      onChange={(value) => {
        onChange(KIND_ORDER.find((each) => each === value) ?? null);
      }}
      className={
        kind === null
          ? 'bg-transparent text-muted-foreground hover:bg-tonal hover:text-foreground'
          : 'bg-tonal text-foreground'
      }
    />
  );
}
