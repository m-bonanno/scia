import { Stack, Text } from '@viraui/react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { CutText } from '@/components/cut-text.tsx';
import type { RowPlace } from './row-place.ts';
import { RowTile } from './row-tile.tsx';

interface RowBodyProps {
  readonly place: RowPlace;
  readonly icon: LucideIcon;
  readonly nameId: string;
  readonly name: string;
  readonly lineId: string;
  readonly line: ReactNode;
  // The line as it is drawn, where it holds words for a screen reader alone too.
  readonly wholeLine?: string;
  readonly failed?: boolean;
  // A line that must not lose its end wraps instead of being cut.
  readonly wraps: boolean;
  // Its actions go under its name wherever the row is narrow, whatever they hold.
  readonly actionsUnder?: boolean;
  // What stands before the tile: a folder's arrow.
  readonly lead?: ReactNode;
  readonly actions: ReactNode;
  // Under it all: a bar, a choice.
  readonly children?: ReactNode;
}

// What a row of any kind is made of: its tile, its name over its line, and its actions.
export function RowBody({
  place,
  icon,
  nameId,
  name,
  lineId,
  line,
  wholeLine,
  failed = false,
  wraps,
  actionsUnder = false,
  lead,
  actions,
  children,
}: RowBodyProps): ReactNode {
  const lineLook = {
    id: lineId,
    tone: failed ? 'danger' : 'muted',
  } as const;
  // A folder has up to five actions: they go under its name whatever its line says.
  const breaks = wraps || actionsUnder || lead !== undefined;
  return (
    <Stack role="gridcell" enableContainer={breaks} rowGap="s">
      <Stack direction="row" wrap={breaks} vAlign="center" columnGap="s" rowGap="xs">
        {lead}
        <RowTile icon={icon} state={place.selected} anySelected={place.anySelected} />
        <Stack className={actionsUnder ? 'row-words over-actions' : 'row-words'} minWidth="0">
          {/* A name comes in any script: its own direction says where it begins and is cut. */}
          <CutText id={nameId} weight={500} dir="auto">
            {name}
          </CutText>
          {wraps ? (
            <Text size="s" trim={false} {...lineLook}>
              {line}
            </Text>
          ) : (
            <CutText whole={wholeLine} {...lineLook}>
              {line}
            </CutText>
          )}
        </Stack>
        <Stack
          className="at-end"
          direction="row"
          wrap={breaks}
          hAlign="end"
          vAlign="center"
          columnGap={actionsUnder ? 's' : '2xs'}
          rowGap="2xs"
        >
          {actions}
        </Stack>
      </Stack>
      {children}
    </Stack>
  );
}
