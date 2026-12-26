import type { SavedLink } from '@scia/contracts';
import { Link } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { addressOf } from '@/features/downloads/shown-name.ts';
import { AccountRow } from './account-row.tsx';
import { savedLinkLine } from './saved-link-line.ts';
import { itemOf } from './use-held-focus.ts';

interface SavedLinkRowProps {
  readonly saved: SavedLink;
  // Whether it is in Scia's list, and the row it is there: not known for one that opened into
  // several files.
  readonly listed: boolean;
  readonly listedAt: string | undefined;
  readonly busy: boolean;
  readonly onTake: (link: string) => void;
  readonly onDelete: (link: string) => void;
  readonly onShow: (rowKey: string | undefined) => void;
}

// A link saved on the account (#595): a bookmark, which stays when it is downloaded and is deleted
// also while it is in Scia's list.
export const SavedLinkRow = memo(function SavedLinkRow({
  saved,
  listed,
  listedAt,
  busy,
  onTake,
  onDelete,
  onShow,
}: SavedLinkRowProps): ReactNode {
  const { link } = saved;
  return (
    <AccountRow
      icon={Link}
      item={itemOf('link', link)}
      name={saved.name ?? addressOf(link)}
      line={savedLinkLine(saved, listed)}
      busy={busy}
      onDelete={() => {
        onDelete(link);
      }}
      action={
        listed
          ? {
              word: 'Show',
              showsTheWay: true,
              press: () => {
                onShow(listedAt);
              },
            }
          : {
              word: 'Download',
              press: () => {
                onTake(link);
              },
            }
      }
    />
  );
});
