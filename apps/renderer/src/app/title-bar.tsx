import { SROnly, Stack, Text } from '@viraui/react';
import { ArrowDown, Magnet, Settings } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { IconButton } from '@/components/icon-button.tsx';
import { formatSpeed, SEPARATOR } from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { Logo } from './logo.tsx';

interface TitleBarProps {
  // The sum of every running download; zero hides the reading.
  readonly bytesPerSecond: number;
  // Shown beside the speed while it is on: why the downloads go no faster.
  readonly speedLimitBytesPerSecond: number | null;
  readonly onOpenSettings: () => void;
  // The panel of the account's magnets: offered only while AllDebrid is connected (#138).
  readonly magnets?: {
    readonly open: boolean;
    readonly panelId: string;
    readonly onToggle: () => void;
  };
  readonly magnetsToggleRef?: Ref<HTMLButtonElement> | undefined;
  // Beside the name: the version, and an update to restart for (`UpdateOffer`).
  readonly beside?: ReactNode;
}

// The window's title bar, drawn by the page beside the window's own buttons. It moves the
// window; only what can be pressed in it takes the pointer.
export function TitleBar({
  bytesPerSecond,
  speedLimitBytesPerSecond,
  onOpenSettings,
  magnets,
  magnetsToggleRef,
  beside,
}: TitleBarProps): ReactNode {
  return (
    <Stack
      render={<header />}
      className="title-bar"
      enableContainer
      direction="row"
      vAlign="center"
      columnGap="s"
      hPadding={['m', 'xs']}
    >
      <Logo />
      <Text size="s" weight="semibold" tracking="-0.025em" whiteSpace="nowrap">
        Scia
      </Text>
      {beside}
      <Stack className="at-end" direction="row" vAlign="center" columnGap="s">
        {bytesPerSecond > 0 && (
          // Under the speed, where the bar has no room for the limit beside it.
          <Text
            size="s"
            tone="muted"
            whiteSpace="nowrap"
            className="total-speed"
            render={
              <Stack inline direction="row" wrap vAlign="center" columnGap="xs" render={<span />} />
            }
          >
            <Stack inline direction="row" vAlign="center" columnGap="xs" render={<span />}>
              <ArrowDown size={14} color="var(--accent)" aria-hidden="true" />
              <SROnly>Total speed: </SROnly>
              <span>{formatSpeed(bytesPerSecond)}</span>
            </Stack>
            {speedLimitBytesPerSecond !== null && (
              <span>{`${SEPARATOR}limit ${formatSpeed(speedLimitBytesPerSecond)}`}</span>
            )}
          </Text>
        )}
        {magnets !== undefined && (
          <IconButton
            {...(magnetsToggleRef === undefined ? {} : { ref: magnetsToggleRef })}
            label={`${SERVICE_NAME.alldebrid} magnets`}
            className="no-drag"
            variant={magnets.open ? 'secondary' : 'flat'}
            aria-expanded={magnets.open}
            aria-controls={magnets.open ? magnets.panelId : undefined}
            // Pressed, it moves the focus into the panel or back: a held Enter would press on.
            onKeyDown={swallowHeldEnter}
            onClick={magnets.onToggle}
          >
            <Magnet aria-hidden="true" />
          </IconButton>
        )}
        <IconButton label="Settings" className="no-drag" onClick={onOpenSettings}>
          <Settings aria-hidden="true" />
        </IconButton>
      </Stack>
    </Stack>
  );
}
