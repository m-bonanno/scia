import { SEPARATOR } from '@scia/contracts/locale';
import { SERVICE_NAME } from '@scia/contracts';
import { SROnly, Stack, Text } from '@viraui/react';
import { ArrowDown, ArrowLeft, CloudDownload, Pause, Settings } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { IconButton } from '@/components/icon-button.tsx';
import { formatLimit, formatSpeed } from '@/lib/format.ts';
import { Logo } from './logo.tsx';

interface TitleBarProps {
  // Everything was paused at once: said here, in sight on every page, or a link added meanwhile
  // would seem not to work (#648).
  readonly paused?: boolean;
  // The sum of every running download; zero hides the reading.
  readonly bytesPerSecond: number;
  // Shown beside the speed while it is on: why the downloads go no faster.
  readonly speedLimitBytesPerSecond: number | null;
  readonly onOpenSettings: () => void;
  // The page of the account, or the list again: offered only while AllDebrid is connected (#592).
  readonly account?: { readonly open: boolean; readonly onToggle: () => void };
  readonly accountToggleRef?: Ref<HTMLButtonElement> | undefined;
  // Beside the name: the version, and an update to restart for (`UpdateOffer`).
  readonly beside?: ReactNode;
}

// The window's title bar, drawn by the page beside the window's own buttons. It moves the
// window; only what can be pressed in it takes the pointer.
export function TitleBar({
  paused = false,
  bytesPerSecond,
  speedLimitBytesPerSecond,
  onOpenSettings,
  account,
  accountToggleRef,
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
      {/* The version is on the name's line of writing (#771). The name's room, more than the version
          takes above and below, keeps the name in the middle of the bar. */}
      <Stack direction="row" vAlign="baseline" columnGap="s" minWidth="0">
        <Text size="s" weight="semibold" tracking="-0.025em" whiteSpace="nowrap" vPadding="s">
          Scia
        </Text>
        {beside}
      </Stack>
      <Stack className="at-end" direction="row" vAlign="center" columnGap="s">
        {paused && (
          <Text
            size="s"
            whiteSpace="nowrap"
            className="all-paused"
            render={
              <Stack inline direction="row" vAlign="center" columnGap="xs" render={<span />} />
            }
          >
            <Pause size={14} color="var(--accent)" aria-hidden="true" />
            Paused
          </Text>
        )}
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
              <span>{`${SEPARATOR}limit ${formatLimit(speedLimitBytesPerSecond)}`}</span>
            )}
          </Text>
        )}
        {account !== undefined && (
          <IconButton
            {...(accountToggleRef === undefined ? {} : { ref: accountToggleRef })}
            label={account.open ? 'Back to downloads' : SERVICE_NAME.alldebrid}
            className="no-drag"
            variant={account.open ? 'secondary' : 'flat'}
            // Pressed, it moves the focus into the page or back: a held Enter would press on.
            onKeyDown={swallowHeldEnter}
            onClick={account.onToggle}
          >
            {account.open ? <ArrowLeft aria-hidden="true" /> : <CloudDownload aria-hidden="true" />}
          </IconButton>
        )}
        <IconButton label="Settings" className="no-drag" onClick={onOpenSettings}>
          <Settings aria-hidden="true" />
        </IconButton>
      </Stack>
    </Stack>
  );
}
