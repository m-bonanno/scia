import type { AccountMagnet } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Button, Stack, Surface } from '@viraui/react';
import { Magnet, Trash2 } from 'lucide-react';
import { memo, type ReactNode, useId } from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';
import { CutText } from '@/components/cut-text.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { cardLook } from '@/features/downloads/row-place.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { accountMagnetLine } from './account-magnet-line.ts';
import { itemOf } from './use-held-focus.ts';

interface AccountMagnetRowProps {
  readonly magnet: AccountMagnet;
  // The row of Scia's list it is in: its numbers are there, and nowhere else.
  readonly listedAt: string | undefined;
  // Something was asked of it, and what became of it is not known yet.
  readonly busy: boolean;
  readonly onTake: (id: number) => void;
  readonly onRestart: (id: number) => void;
  readonly onDelete: (id: number) => void;
  readonly onShow: (rowKey: string) => void;
}

export const AccountMagnetRow = memo(function AccountMagnetRow({
  magnet,
  listedAt,
  busy,
  onTake,
  onRestart,
  onDelete,
  onShow,
}: AccountMagnetRowProps): ReactNode {
  const nameId = useId();
  const buttonId = useId();
  const press = useOnePress();
  const listed = listedAt !== undefined;
  const failed = magnet.stage === MagnetStage.Failed && !listed;
  const act = {
    [MagnetStage.Ready]: { word: 'Download', press: onTake },
    [MagnetStage.Failed]: { word: 'Start again', press: onRestart },
    [MagnetStage.Fetching]: null,
  }[magnet.stage];
  return (
    <Surface
      {...cardLook(false)}
      render={<Stack enableContainer render={<li data-item={itemOf(magnet.id)} />} />}
    >
      <Stack direction="row" wrap vAlign="center" columnGap="s" rowGap="xs">
        <div data-tile="none" aria-hidden="true">
          <Magnet size={18} />
        </div>
        <Stack className="row-words over-actions" minWidth="0">
          <CutText id={nameId} weight={500} dir="auto">
            {magnet.name}
          </CutText>
          <CutText tone={failed ? 'danger' : 'muted'}>
            {listed ? 'In Scia’s list' : accountMagnetLine(magnet)}
          </CutText>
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
          {/* What Scia does with a magnet is on its row in the list: here it is only shown the way. */}
          {!listed && (
            <ConfirmButton
              label="Delete"
              of={nameId}
              confirmLabel={`Delete from ${SERVICE_NAME.alldebrid}`}
              destructive
              busy={busy}
              onConfirm={() => {
                onDelete(magnet.id);
              }}
            >
              <Trash2 aria-hidden="true" />
            </ConfirmButton>
          )}
          {/* One element whatever the press made of it: the focus stays where it was, and the rest of a
          double click on Download does not press Show. */}
          {(listed || act !== null) && (
            <Button
              size="s"
              variant="secondary"
              id={buttonId}
              data-main
              // By the name drawn beside it, whose tooltip then opens for the button too.
              aria-labelledby={`${buttonId} ${nameId}`}
              aria-disabled={busy && !listed ? true : undefined}
              onKeyDown={press.onKeyDown}
              onClick={(event) => {
                if (press.sawTheOneBefore(event)) return;
                if (listed) onShow(listedAt);
                else if (!busy) act?.press(magnet.id);
              }}
            >
              {listed ? 'Show' : act?.word}
            </Button>
          )}
        </Stack>
      </Stack>
    </Surface>
  );
});
