import { Button, Text } from '@viraui/react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { useOnePress } from '@/components/one-press.ts';

interface PageButtonProps {
  readonly label: string;
  // Asks main to open a page in the person's browser; rejects when none took it.
  readonly open: () => Promise<unknown>;
  readonly notOpened: string;
}

// A quiet button for a page outside Scia. Drawn in a row that wraps, its failure on a line of its
// own under the buttons beside it.
export function PageButton({ label, open, notOpened }: PageButtonProps): ReactNode {
  const press = useOnePress();
  const [failed, setFailed] = useState(false);
  const whyId = useId();
  // Every ask carries its turn, moved on at each press: main answers in the system's own time, and
  // an answer is said only while its ask is still the last one.
  const turn = useRef(0);

  return (
    <>
      <Button
        size="s"
        variant="flat"
        aria-describedby={failed ? whyId : undefined}
        onKeyDown={press.onKeyDown}
        onClick={(event) => {
          if (press.sawTheOneBefore(event)) return;
          setFailed(false);
          turn.current += 1;
          const mine = turn.current;
          open().catch(() => {
            if (mine === turn.current) setFailed(true);
          });
        }}
      >
        {label}
      </Button>
      {failed && (
        <Text
          size="s"
          tone="danger"
          style={{ flexBasis: '100%', order: 1 }}
          render={<p id={whyId} role="alert" />}
        >
          {notOpened}
        </Text>
      )}
    </>
  );
}
