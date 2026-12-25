import type { FileKind } from '@scia/core';
import { Button, Menu } from '@viraui/react';
import { ChevronDown, Funnel } from 'lucide-react';
import { type ReactNode, type Ref, useImperativeHandle, useRef } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { IconButton } from '@/components/icon-button.tsx';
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
const ALL_LABEL = 'All kinds';

// At rest it is an icon, as the search beside it is: "All kinds" takes the room the line has not
// (#534). A kind chosen is said, on the ground of what is in force.
export function KindMenu({ kind, onChange, ref }: KindMenuProps): ReactNode {
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => trigger.current?.focus() }), []);
  return (
    <Menu
      // The icon and the word are two buttons: at a choice, the one that opened the menu is gone and
      // cannot have the focus back. A focus that went elsewhere meanwhile stays there.
      onOpenChangeComplete={(open) => {
        const held = document.activeElement;
        if (open || (held !== document.body && held?.closest('[role="menu"]') === null)) return;
        trigger.current?.focus();
      }}
    >
      <Menu.Trigger
        ref={trigger}
        // Held on, it would choose the first kind as the menu opens.
        onKeyDown={swallowHeldEnter}
        render={
          kind === null ? (
            <IconButton label={`Kind: ${ALL_LABEL}`} data-tip={ALL_LABEL}>
              <Funnel aria-hidden="true" />
            </IconButton>
          ) : (
            <Button
              size="s"
              variant="secondary"
              addon={<ChevronDown aria-hidden="true" />}
              addonPosition="end"
              aria-label={`Kind: ${KIND_LABELS[kind]}`}
            >
              {KIND_LABELS[kind]}
            </Button>
          )
        }
      />
      <Menu.Popup align="end">
        <Menu.RadioGroup
          aria-label="Kind"
          value={kind ?? ALL}
          onValueChange={(value) => {
            onChange(KIND_ORDER.find((each) => each === value) ?? null);
          }}
        >
          <Menu.RadioItem value={ALL} closeOnClick>
            {ALL_LABEL}
          </Menu.RadioItem>
          {KIND_ORDER.map((each) => (
            <Menu.RadioItem key={each} value={each} closeOnClick>
              {KIND_LABELS[each]}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Popup>
    </Menu>
  );
}
