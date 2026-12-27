import { Button, Surface } from '@viraui/react';
import { type LucideIcon, Trash2 } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';
import { useGridTabIndex } from '@/components/in-grid.ts';
import { useOnePress } from '@/components/one-press.ts';
import { usePressSpins } from '@/components/press-spins.ts';
import { RowBody } from '@/features/downloads/row-body.tsx';
import { cardLook, rowAttributes } from '@/features/downloads/row-place.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';

// Where it stands on the page, each part by itself: a row whose parts are the same is not drawn
// again, and an account holds up to 1,000.
export interface AccountPlace {
  readonly rowKey: string;
  readonly position: number;
  readonly of: number;
  readonly tabStop: boolean;
  readonly selected: boolean;
  readonly anySelected: boolean;
}

interface AccountRowProps {
  readonly place: AccountPlace;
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

// The page keeps its focus itself (`use-held-focus.ts`).
const rowRef = () => undefined;

// A row of what is on the account: a magnet, or a saved link.
export function AccountRow({
  place: { selected, ...at },
  icon,
  name,
  line,
  failed = false,
  busy,
  onDelete,
  action,
}: AccountRowProps): ReactNode {
  const press = useOnePress();
  const tabIndex = useGridTabIndex();
  const nameId = useId();
  const lineId = useId();
  const buttonId = useId();
  const held = busy && action?.showsTheWay !== true;
  const { spins, pressed } = usePressSpins(held);
  const place = {
    ...at,
    level: 1,
    selected: selected ? 'all' : 'none',
    arrives: false,
    rowRef,
  } as const;
  return (
    <Surface {...rowAttributes(place, `${nameId} ${lineId}`)} {...cardLook(selected)}>
      <RowBody
        place={place}
        icon={icon}
        nameId={nameId}
        name={name}
        lineId={lineId}
        line={line}
        failed={failed}
        wraps={false}
        actionsUnder
        actions={
          <>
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
            {/* One element whatever the press made of it: the focus stays where it was, and the rest
                of a double click on Download does not press Show. */}
            {action !== null && (
              <Button
                size="s"
                variant="secondary"
                id={buttonId}
                data-main
                tabIndex={tabIndex}
                // By the name drawn beside it, whose tooltip then opens for the button too.
                aria-labelledby={`${buttonId} ${nameId}`}
                aria-disabled={held ? true : undefined}
                loading={spins}
                onKeyDown={press.onKeyDown}
                onClickCapture={press.sawTheOneBefore}
                onClick={(event) => {
                  if (press.sawTheOneBefore(event) || held) return;
                  pressed();
                  action.press();
                }}
              >
                {action.word}
              </Button>
            )}
          </>
        }
      />
    </Surface>
  );
}
