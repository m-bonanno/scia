import { Button, Stack, Surface } from '@viraui/react';
import { type LucideIcon, Trash2 } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';
import { CutText } from '@/components/cut-text.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { cardLook } from '@/features/downloads/row-place.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';

interface AccountRowProps {
  // What names it in the page, whichever group it is in (`use-held-focus.ts`).
  readonly item: string;
  readonly icon: LucideIcon;
  readonly name: string;
  readonly line: string;
  readonly failed?: boolean;
  // Something was asked of it, and what became of it is not known yet.
  readonly busy: boolean;
  // Null for what is not deleted from here.
  readonly onDelete: (() => void) | null;
  // Its main button, null for one with nothing to do. One that only shows the way is never busy.
  readonly action: {
    readonly word: string;
    readonly press: () => void;
    readonly showsTheWay?: boolean;
  } | null;
}

// A row of what is on the account: a magnet, or a saved link.
export function AccountRow({
  item,
  icon: Icon,
  name,
  line,
  failed = false,
  busy,
  onDelete,
  action,
}: AccountRowProps): ReactNode {
  const press = useOnePress();
  const nameId = useId();
  const buttonId = useId();
  const held = busy && action?.showsTheWay !== true;
  return (
    <Surface
      {...cardLook(false)}
      render={<Stack enableContainer render={<li data-item={item} />} />}
    >
      <Stack direction="row" wrap vAlign="center" columnGap="s" rowGap="xs">
        <div data-tile="none" aria-hidden="true">
          <Icon size={18} />
        </div>
        <Stack className="row-words over-actions" minWidth="0">
          <CutText id={nameId} weight={500} dir="auto">
            {name}
          </CutText>
          <CutText tone={failed ? 'danger' : 'muted'}>{line}</CutText>
        </Stack>
        <Stack
          className="at-end"
          direction="row"
          wrap
          hAlign="end"
          vAlign="center"
          columnGap="s"
          rowGap="2xs"
        >
          {onDelete !== null && (
            <ConfirmButton
              label="Delete"
              of={nameId}
              confirmLabel={`Delete from ${SERVICE_NAME.alldebrid}`}
              destructive
              busy={busy}
              onConfirm={onDelete}
            >
              <Trash2 aria-hidden="true" />
            </ConfirmButton>
          )}
          {/* One element whatever the press made of it: the focus stays where it was, and the rest of
              a double click on Download does not press Show. */}
          {action !== null && (
            <Button
              size="s"
              variant="secondary"
              id={buttonId}
              data-main
              // By the name drawn beside it, whose tooltip then opens for the button too.
              aria-labelledby={`${buttonId} ${nameId}`}
              aria-disabled={held ? true : undefined}
              onKeyDown={press.onKeyDown}
              onClick={(event) => {
                if (press.sawTheOneBefore(event) || held) return;
                action.press();
              }}
            >
              {action.word}
            </Button>
          )}
        </Stack>
      </Stack>
    </Surface>
  );
}
