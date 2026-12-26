import type { AccountMagnet } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { Magnet } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { accountMagnetLine } from './account-magnet-line.ts';
import { type AccountPlace, AccountRow } from './account-row.tsx';

interface AccountMagnetRowProps extends AccountPlace {
  readonly magnet: AccountMagnet;
  // The row of Scia's list it is in: its numbers are there, and nowhere else.
  readonly listedAt: string | undefined;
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
  ...place
}: AccountMagnetRowProps): ReactNode {
  const { id, stage } = magnet;
  const shared = { icon: Magnet, place, name: magnet.name, busy };
  if (listedAt !== undefined) {
    // What Scia does with a magnet is on its row in the list: here it is only shown the way.
    return (
      <AccountRow
        {...shared}
        line="In Scia’s list"
        onDelete={null}
        action={{
          word: 'Show',
          showsTheWay: true,
          press: () => {
            onShow(listedAt);
          },
        }}
      />
    );
  }
  const act = {
    [MagnetStage.Ready]: { word: 'Download', press: onTake },
    [MagnetStage.Failed]: { word: 'Start again', press: onRestart },
    [MagnetStage.Fetching]: null,
  }[stage];
  return (
    <AccountRow
      {...shared}
      line={accountMagnetLine(magnet)}
      failed={stage === MagnetStage.Failed}
      onDelete={() => {
        onDelete(id);
      }}
      action={
        act && {
          word: act.word,
          press: () => {
            act.press(id);
          },
        }
      }
    />
  );
});
