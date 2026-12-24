import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn.ts';
import { ICON_BUTTON, ICON_BUTTON_ON_TONAL } from './button-styles.ts';
import { useGridTabIndex } from './in-grid.ts';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  // What the button does, for whoever cannot see its icon and as its tooltip.
  readonly label: string;
  // It sits on a `tonal` ground, not on the background or a surface.
  readonly onTonal?: boolean;
  // The keys that do the same, said in the tooltip: "Ctrl+F".
  readonly shortcut?: string;
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  onTonal = false,
  shortcut,
  children,
  className,
  ref,
  ...rest
}: IconButtonProps): ReactNode {
  const gridTabIndex = useGridTabIndex();
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={shortcut === undefined ? label : `${label} (${shortcut})`}
      className={cn(onTonal ? ICON_BUTTON_ON_TONAL : ICON_BUTTON, className)}
      {...rest}
      tabIndex={rest.tabIndex ?? gridTabIndex}
    >
      {children}
    </button>
  );
}
