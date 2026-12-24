import { IconButton as ViraIconButton, type IconButtonProps as ViraProps } from '@viraui/react';
import type { ReactNode } from 'react';
import { useGridTabIndex } from './in-grid.ts';

interface IconButtonProps extends Omit<
  ViraProps,
  'aria-label' | 'aria-labelledby' | 'children' | 'icon'
> {
  // What the button does, for whoever cannot see its icon and as its tooltip.
  readonly label: string;
  // The keys that do the same, said in the tooltip: "Ctrl+F".
  readonly shortcut?: string;
  readonly children: ReactNode;
}

export function IconButton({ label, shortcut, children, ...rest }: IconButtonProps): ReactNode {
  const gridTabIndex = useGridTabIndex();
  return (
    <ViraIconButton
      size="s"
      variant="flat"
      icon={children}
      aria-label={label}
      // The tooltip is not read aloud: these are, in the attribute's own names of the keys.
      aria-keyshortcuts={shortcut?.replace('Ctrl', 'Control')}
      data-tip={shortcut === undefined ? label : `${label} (${shortcut})`}
      {...rest}
      tabIndex={rest.tabIndex ?? gridTabIndex}
    />
  );
}
