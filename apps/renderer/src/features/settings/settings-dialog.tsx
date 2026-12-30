import { SERVICE_NAME, type Settings, SETTINGS_LIMITS, type SettingsPatch } from '@scia/contracts';
import {
  FolderChange,
  isFolderChange,
  SELF_UPDATING_PLATFORMS,
  type UpdateState,
} from '@scia/contracts/bridge';
import { BreakpointsProvider, Button, Dialog, Stack, Text, useBreakpoints } from '@viraui/react';
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { EngineAway } from '@/features/notices/engine-away.tsx';
import { api } from '@/lib/api.ts';
import { bridge } from '@/lib/bridge.ts';
import { FOLDER_NOT_CHANGED, FOLDER_REFUSED, settingNotChangedMessage } from '@/lib/messages.ts';
import { CloseChoice } from './close-choice.tsx';
import { IntegrationsSection } from './integrations.tsx';
import { SettingNumber } from './setting-number.tsx';
import { SettingRow } from './setting-row.tsx';
import { SettingSwitch } from './setting-switch.tsx';
import { SettingsSection } from './settings-section.tsx';
import { SiteAccountsSection } from './site-accounts.tsx';
import { SpeedLimit } from './speed-limit.tsx';
import { ReportProblem } from './report-problem.tsx';
import { SupportScia } from './support-scia.tsx';
import { FontChoice } from './font-choice.tsx';
import { ThemeChoice } from './theme-choice.tsx';
import { type CheckedUpdate, UpdateRow } from './update-row.tsx';
import { type KeptServices, useKeptServices } from './use-kept-services.ts';

// The title bar's 40 px stay the window's, whose own buttons are there on Windows: the sheet ends
// 8 px above the window's bottom, and at its tallest 8 px below the bar.
const TALLEST = 'calc(100dvh - 3.5rem)';
const WIDTH = '32rem';

interface SettingsContentProps {
  readonly onError: (error: unknown) => void;
  // Told a sentence the dialog wrote itself: a change the engine did not keep.
  readonly tell: (sentence: string) => void;
  // What the page last learned of the engine's settings.
  readonly settings: Settings | null;
  // The page's one series of asks of the settings, shared with its own read.
  readonly learn: (ask: Promise<Settings>) => Promise<Settings>;
  // How tall the notices at the window's bottom are: 0 while none is shown.
  readonly noticesHeight?: number;
  readonly engineAway?: boolean;
  // What main says of the update, which the title bar shows too, and a check for a new one.
  readonly update: UpdateState;
  readonly checkForUpdates: () => Promise<CheckedUpdate>;
  readonly ref?: Ref<SettingsLayer | null>;
}

interface SettingsDialogProps extends SettingsContentProps {
  readonly open: boolean;
  readonly onClose: () => void;
  // A dialog that may open over Settings: inside it, so that Escape answers the one on top alone.
  readonly over?: ReactNode;
}

// What the page draws over Settings while it is open — its notices — needs the sheet, and the top
// of it for a focus left on nothing there.
export interface SettingsLayer {
  readonly element: HTMLElement;
  readonly top: () => HTMLElement | null;
}

export function SettingsDialog(props: SettingsDialogProps): ReactNode {
  return (
    <BreakpointsProvider>
      <SettingsSheet {...props} />
    </BreakpointsProvider>
  );
}

function SettingsSheet({ open, onClose, over, ...content }: SettingsDialogProps): ReactNode {
  const services = useKeptServices();
  const body = useRef<HTMLDivElement>(null);
  // With the page enlarged the line under the title would leave the settings no room: it does not
  // scroll away with them.
  const roomy = useBreakpoints('extra-small');
  return (
    <Dialog
      open={open}
      // It closes by Escape or its button alone: a stray press would lose a key half typed. A drag
      // is left alone in the whole page (index.html).
      disablePointerDismissal
      onOpenChange={(opens, details) => {
        if (opens) return;
        // Held on the sheet's own button, it would press the one that opened it, and open it again.
        if (details.reason === 'close-press') swallowHeldEnter({ key: 'Enter' });
        // A number still being typed is kept as its field is left, which Escape does not do.
        body.current?.focus({ preventScroll: true });
        onClose();
      }}
      // ViraUI leaves the focus on the sheet, outside what scrolls, where Page Down does nothing. Not
      // before it is open: the way back to the button that opened it would be lost.
      onOpenChangeComplete={(opened) => {
        if (opened && document.activeElement === sheetOf(body.current)) body.current?.focus();
      }}
    >
      <Dialog.Sheet
        title="Settings"
        description={roomy ? 'Changes are saved as you make them.' : undefined}
        showCloseButton
        showHandle={false}
        fitContent
        maxContentWidth={WIDTH}
        maxHeight={TALLEST}
      >
        <SettingsContent {...content} body={body} services={services} />
        {/* Where its menus open: as large as the sheet, they stay below the title bar, where the
            window's own buttons are. */}
        <div className="menus">
          <div />
        </div>
        {over}
      </Dialog.Sheet>
    </Dialog>
  );
}

function sheetOf(inside: HTMLElement | null): HTMLElement | null {
  return inside?.closest<HTMLElement>('[role="dialog"]') ?? null;
}

// Mounted at each opening: what was said of a folder, or typed, belongs to the visit.
function SettingsContent({
  onError,
  tell,
  settings,
  learn,
  noticesHeight = 0,
  engineAway = false,
  update,
  checkForUpdates,
  ref,
  body,
  services,
}: SettingsContentProps & {
  readonly body: RefObject<HTMLDivElement | null>;
  readonly services: KeptServices;
}): ReactNode {
  useImperativeHandle<SettingsLayer | null, SettingsLayer | null>(ref, () => {
    const element = sheetOf(body.current);
    // The first button of the sheet is the one that closes it.
    return element === null ? null : { element, top: () => element.querySelector('button') };
  }, [body]);
  // Heard as it becomes true: the page said it before Settings opened.
  const [awayBefore, setAwayBefore] = useState(engineAway);
  if (awayBefore && !engineAway) setAwayBefore(false);
  const [folderRefused, setFolderRefused] = useState(false);
  const folderLabelId = useId();
  const folderPathId = useId();
  const folderRefusalId = useId();
  const shell = bridge();
  // The betas are offered where Scia updates itself: in the app, on a system with an installer.
  const updatesItself =
    shell !== undefined && (SELF_UPDATING_PLATFORMS as readonly string[]).includes(shell.platform);

  useEffect(() => {
    learn(api.settings()).catch(onError);
  }, [onError, learn]);

  // The page names no folder: main shows the system's dialog and tells the engine, and the
  // page reads back what the engine kept.
  // Main answers what became of the folder; it fails for what is not about a folder (the system's
  // dialog, an engine that is silent or restarting). Either way the settings are read again: an
  // engine that answered main too late may have taken the folder all the same, so a failure, or
  // an answer the page does not know, is told only when the folder read again is the one before
  // (#142). An engine that takes it after that read too is told as a folder not changed, and shows
  // it at the next read: trying again sets the same folder, and nothing is lost.
  const changeFolder = () => {
    setFolderRefused(false);
    const before = settings?.downloadDirectory;
    let unsaid = false;
    shell
      ?.chooseDownloadFolder()
      .then(
        (change) => {
          unsaid = !isFolderChange(change);
          setFolderRefused(change === FolderChange.Refused);
        },
        () => {
          unsaid = true;
        },
      )
      .then(() => learn(api.settings()))
      .then((kept) => {
        if (unsaid && kept.downloadDirectory === before) tell(FOLDER_NOT_CHANGED);
      })
      .catch(onError);
  };

  // One setting at a time, named by the key it changes, so that the name and the change cannot
  // part: a change the engine did not keep is told by that name (#142). A change whose answer was
  // lost may have landed all the same: the settings are read again, and the change is told lost
  // unless the value read is the one asked for (#59, #321).
  const change = async <K extends keyof SettingsPatch>(setting: K, value: SettingsPatch[K]) => {
    const patch: SettingsPatch = { [setting]: value };
    try {
      await learn(api.updateSettings(patch));
    } catch (error) {
      const read = await learn(api.settings()).catch(() => null);
      if (read?.[setting] !== value) tell(settingNotChangedMessage(setting, error));
    }
  };

  return (
    <ScrollRoom
      holds="room-under-notices"
      style={
        {
          minInlineSize: `min(${WIDTH}, 100vw - 2rem)`,
          '--notices-height': `${String(noticesHeight)}px`,
        } as CSSProperties
      }
    >
      {/* It takes the focus to scroll by the keys, and shows none: it is all there is in sight. */}
      <div ref={body} tabIndex={-1} style={{ outline: 'none' }}>
        <Stack
          // More between its sections than between the rows of one.
          rowGap="xl"
          hPadding="m"
          vPadding="m"
        >
          {engineAway && <EngineAway heard={!awayBefore} />}
          {settings !== null && (
            <SettingsSection title="Downloads">
              <SettingRow
                label={<span id={folderLabelId}>Download folder</span>}
                below={
                  <>
                    <Text render={<output id={folderPathId} />} size="s" tone="muted">
                      {settings.downloadDirectory}
                    </Text>
                    {folderRefused && (
                      <Text render={<p id={folderRefusalId} role="alert" />} size="s" tone="danger">
                        {FOLDER_REFUSED}
                      </Text>
                    )}
                  </>
                }
              >
                {/* Its one word is told what it changes by the setting beside it, and by the refusal
                    while there is one. */}
                {shell !== undefined && (
                  <Button
                    size="s"
                    variant="secondary"
                    aria-describedby={
                      folderRefused
                        ? `${folderLabelId} ${folderPathId} ${folderRefusalId}`
                        : `${folderLabelId} ${folderPathId}`
                    }
                    onClick={changeFolder}
                  >
                    Change…
                  </Button>
                )}
              </SettingRow>
              <SettingNumber
                label="Simultaneous downloads"
                hint="The others wait in the queue for their turn."
                value={settings.maxConcurrentDownloads}
                {...SETTINGS_LIMITS.maxConcurrentDownloads}
                onChange={(maxConcurrentDownloads) =>
                  change('maxConcurrentDownloads', maxConcurrentDownloads)
                }
              />
              <SettingNumber
                label="Connections per download"
                hint="The most Scia opens. It starts with one and adds more while they help."
                value={settings.connectionsPerDownload}
                {...SETTINGS_LIMITS.connectionsPerDownload}
                onChange={(connectionsPerDownload) =>
                  change('connectionsPerDownload', connectionsPerDownload)
                }
              />
              <SpeedLimit
                value={settings.speedLimitBytesPerSecond}
                onChange={(speedLimitBytesPerSecond) => {
                  void change('speedLimitBytesPerSecond', speedLimitBytesPerSecond);
                }}
              />
              {/* Main reads the clipboard: a browser tab has no main to do it. */}
              {shell !== undefined && (
                <SettingSwitch
                  label="Take links from the clipboard"
                  hint={`Copied links to files and videos wait in the list. Magnets go to ${SERVICE_NAME.alldebrid} at once while it is connected.`}
                  value={settings.watchClipboard}
                  onChange={(watchClipboard) => {
                    void change('watchClipboard', watchClipboard);
                  }}
                />
              )}
            </SettingsSection>
          )}
          <IntegrationsSection services={services} onError={onError} />
          <SiteAccountsSection
            services={services}
            onError={onError}
            takeFocus={() => body.current?.focus({ preventScroll: true })}
          />
          {settings !== null && (
            <SettingsSection title="App">
              <ThemeChoice
                value={settings.theme}
                onChange={(theme) => {
                  void change('theme', theme);
                }}
              />
              <FontChoice
                value={settings.font}
                onChange={(font) => {
                  void change('font', font);
                }}
              />
              {/* The window is main's: a browser tab has none to close. */}
              {shell !== undefined && (
                <CloseChoice
                  value={settings.windowClose}
                  onChange={(windowClose) => {
                    void change('windowClose', windowClose);
                  }}
                />
              )}
              {updatesItself && (
                <SettingSwitch
                  label="Beta versions"
                  hint="Also update to versions still being tried. Scia updates itself when you quit it."
                  value={settings.betaUpdates}
                  onChange={(betaUpdates) => {
                    void change('betaUpdates', betaUpdates);
                  }}
                />
              )}
              {update.selfUpdating && (
                <UpdateRow
                  update={update}
                  betaUpdates={settings.betaUpdates}
                  check={checkForUpdates}
                />
              )}
            </SettingsSection>
          )}
          <Stack
            direction="row"
            wrap
            hAlign="space-between"
            vAlign="center"
            columnGap="m"
            rowGap="xs"
            // Between the edges of the rows above.
            hPadding="m"
          >
            <Text size="s" tone="muted">
              Scia {shell?.version ?? 'development'}
            </Text>
            <ReportProblem />
            <SupportScia />
          </Stack>
        </Stack>
      </div>
    </ScrollRoom>
  );
}
