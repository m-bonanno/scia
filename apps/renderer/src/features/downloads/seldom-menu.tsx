import { Toolbar } from '@base-ui/react/toolbar';
import { Menu } from '@viraui/react';
import { Ellipsis } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { IconButton } from '@/components/icon-button.tsx';
import type { BarAct } from './action-bar.tsx';

const LABEL = 'More actions';
// The title bar is the window's, whose own buttons are there on Windows: 40 px, and 8 below it.
const ROOM = { top: 48, right: 5, bottom: 5, left: 5 };

// What is asked of a selection too seldom for a button of its own (#888).
export function SeldomMenu({ acts }: { readonly acts: readonly BarAct[] }): ReactNode {
  const [open, setOpen] = useState(false);
  // The action whose question its item asks: it goes when the item is left, or the menu closes.
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <Menu
      open={open}
      onOpenChange={(opens) => {
        setOpen(opens);
        setAsking(null);
      }}
    >
      <Toolbar.Button
        render={
          <Menu.Trigger
            // Held on, it would choose the first action as the menu opens.
            onKeyDown={swallowHeldEnter}
            render={
              <IconButton label={LABEL}>
                <Ellipsis aria-hidden="true" />
              </IconButton>
            }
          />
        }
      />
      <Menu.Popup align="end" collisionPadding={ROOM}>
        {acts.map(({ name, label, question, press }) => {
          const asks = question !== undefined && asking !== name;
          return (
            <Menu.Item
              key={name}
              closeOnClick={false}
              onKeyDown={swallowHeldEnter}
              onBlur={() => {
                setAsking(null);
              }}
              onClick={(event) => {
                // The later clicks of a burst are the same press: the item is there until the menu
                // has gone, and a question is never answered by the click that asked it.
                if (event.detail > 1) return;
                if (asks) {
                  setAsking(name);
                  return;
                }
                setOpen(false);
                setAsking(null);
                press();
              }}
            >
              {asking === name ? question : label}
            </Menu.Item>
          );
        })}
      </Menu.Popup>
    </Menu>
  );
}
