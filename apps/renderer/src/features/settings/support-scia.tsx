import { Button, Text } from '@viraui/react';
import { type ReactNode, useRef, useState } from 'react';
import { useOnePress } from '@/components/one-press.ts';
import { bridge } from '@/lib/bridge.ts';
import { SUPPORT_PAGE_NOT_OPENED } from '@/lib/messages.ts';

// A quiet way to support Scia (#271): main opens the page in the person's browser, and Scia itself
// sends nothing. Drawn in a row that wraps, its failure on a line of its own.
export function SupportScia(): ReactNode {
  const press = useOnePress();
  const [failed, setFailed] = useState(false);
  // Every ask carries its turn, moved on at each press: main answers in the system's own time, and
  // an answer is said only while its ask is still the last one.
  const turn = useRef(0);

  const shell = bridge();
  // A page in a plain browser has no main to open the page.
  if (shell === undefined) return null;

  return (
    <>
      <Button
        size="s"
        variant="flat"
        onKeyDown={press.onKeyDown}
        onClick={(event) => {
          if (press.sawTheOneBefore(event)) return;
          setFailed(false);
          turn.current += 1;
          const mine = turn.current;
          shell.openSupportPage().catch(() => {
            if (mine === turn.current) setFailed(true);
          });
        }}
      >
        Support Scia
      </Button>
      {failed && (
        <Text size="s" tone="danger" style={{ flexBasis: '100%' }} render={<p role="alert" />}>
          {SUPPORT_PAGE_NOT_OPENED}
        </Text>
      )}
    </>
  );
}
