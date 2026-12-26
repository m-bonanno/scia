import type { AccountMagnet } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Button, Stack, Surface } from '@viraui/react';
import { Magnet } from 'lucide-react';
import { memo, type ReactNode, useId } from 'react';
import { CutText } from '@/components/cut-text.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { cardLook } from '@/features/downloads/row-place.ts';
import { accountMagnetLine } from './account-magnet-line.ts';

interface AccountMagnetRowProps {
  readonly magnet: AccountMagnet;
  // The row of Scia's list it is in: its numbers are there, and nowhere else.
  readonly listedAt: string | undefined;
  // Pressed for the list, and not known to be there yet.
  readonly taken: boolean;
  readonly onTake: (id: number) => void;
  readonly onShow: (rowKey: string) => void;
}

export const AccountMagnetRow = memo(function AccountMagnetRow({
  magnet,
  listedAt,
  taken,
  onTake,
  onShow,
}: AccountMagnetRowProps): ReactNode {
  const nameId = useId();
  const buttonId = useId();
  const press = useOnePress();
  const listed = listedAt !== undefined;
  const failed = magnet.stage === MagnetStage.Failed && !listed;
  return (
    <Surface
      {...cardLook(false)}
      render={<Stack direction="row" vAlign="center" columnGap="s" render={<li />} />}
    >
      <div data-tile="none" aria-hidden="true">
        <Magnet size={18} />
      </div>
      <Stack className="takes-room">
        <CutText id={nameId} weight={500} dir="auto">
          {magnet.name}
        </CutText>
        <CutText tone={failed ? 'danger' : 'muted'}>
          {listed ? 'In Scia’s list' : accountMagnetLine(magnet)}
        </CutText>
      </Stack>
      {/* One element whatever the press made of it: the focus stays where it was, and the rest of a
          double click on Download does not press Show. */}
      {(listed || magnet.stage === MagnetStage.Ready) && (
        <Button
          size="s"
          variant="secondary"
          id={buttonId}
          // By the name drawn beside it, whose tooltip then opens for the button too.
          aria-labelledby={`${buttonId} ${nameId}`}
          aria-disabled={taken && !listed ? true : undefined}
          onKeyDown={press.onKeyDown}
          onClick={(event) => {
            if (press.sawTheOneBefore(event)) return;
            if (listed) onShow(listedAt);
            else if (!taken) onTake(magnet.id);
          }}
        >
          {listed ? 'Show' : 'Download'}
        </Button>
      )}
    </Surface>
  );
});
