import { type Settings, SETTINGS_LIMITS, type SettingsPatch } from '@scia/contracts';
import { FolderChange, isFolderChange, SELF_UPDATING_PLATFORMS } from '@scia/contracts/bridge';
import { Minus, Plus, X } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { TEXT_BUTTON } from '@/components/button-styles.ts';
import { IconButton } from '@/components/icon-button.tsx';
import { api } from '@/lib/api.ts';
import { bridge } from '@/lib/bridge.ts';
import { cn } from '@/lib/cn.ts';
import { FOLDER_NOT_CHANGED, FOLDER_REFUSED, settingNotChangedMessage } from '@/lib/messages.ts';
import { SettingSwitch } from './setting-switch.tsx';
import { IntegrationsSection } from './integrations.tsx';
import { SpeedLimit } from './speed-limit.tsx';
import { SupportScia } from './support-scia.tsx';
import { roomOverDialog } from './room-over-dialog.ts';
import { ThemeChoice } from './theme-choice.tsx';

// What the window keeps above and below the dialog at its tallest — Chromium's own gap, 2em and
// 6 px, made the page's: the room under the notices is measured from it, and a computed
// `max-height` is no number (`calc(100% - 38px)`, read in Chromium in round 2 of #244).
const DIALOG_GAP_PX = 38;

interface SettingsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onError: (error: unknown) => void;
  // Told a sentence the dialog wrote itself: a change the engine did not keep.
  readonly tell: (sentence: string) => void;
  // What the page last learned of the engine's settings.
  readonly settings: Settings | null;
  // The page's one series of asks of the settings, shared with its own read.
  readonly learn: (ask: Promise<Settings>) => Promise<Settings>;
  // How tall the notices at the window's bottom are: 0 while none is shown.
  readonly noticesHeight?: number;
  readonly ref?: Ref<SettingsLayer | null>;
}

// What the page draws over Settings while it is open — its notices — needs the dialog, and the
// top of it for a focus left on nothing there.
export interface SettingsLayer {
  readonly element: HTMLDialogElement;
  readonly top: () => HTMLElement | null;
}

export function SettingsDialog({
  open,
  onClose,
  onError,
  tell,
  settings,
  learn,
  noticesHeight = 0,
  ref,
}: SettingsDialogProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useImperativeHandle<SettingsLayer | null, SettingsLayer | null>(
    ref,
    () => (dialog.current === null ? null : { element: dialog.current, top: () => close.current }),
    [],
  );
  const [folderRefused, setFolderRefused] = useState(false);
  const folderLabelId = useId();
  const folderPathId = useId();
  const folderRefusalId = useId();
  const shell = bridge();
  // The betas are offered where Scia updates itself: in the app, on a system with an installer.
  const updatesItself =
    shell !== undefined && (SELF_UPDATING_PLATFORMS as readonly string[]).includes(shell.platform);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
    // What was said of a folder belongs to the visit in which it was chosen.
    setFolderRefused(false);
  }, [open]);

  useEffect(() => {
    if (open) learn(api.settings()).catch(onError);
  }, [open, onError, learn]);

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

  // The room it keeps under its end, only where the notices would lie over what it shows: a
  // dialog they do not reach does not move. Read again as they, it or the window change size.
  const shown = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const element = dialog.current;
    const content = shown.current;
    if (!open || element === null || content === null) {
      setRoom(0);
      return undefined;
    }
    const measure = () => {
      setRoom(
        roomOverDialog({
          stack: noticesHeight,
          content: content.offsetHeight,
          window: window.innerHeight,
          tallest: window.innerHeight - DIALOG_GAP_PX,
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open, noticesHeight]);

  // One setting at a time, named by the key it changes, so that the name and the change cannot
  // part: a change the engine did not keep is told by that name (#142). A change whose answer was
  // lost may have landed all the same: the settings are read again, and the change is told lost
  // unless the value read is the one asked for (#59, #321).
  const change = <K extends keyof SettingsPatch>(setting: K, value: SettingsPatch[K]) => {
    const patch: SettingsPatch = { [setting]: value };
    learn(api.updateSettings(patch)).catch((error: unknown) => {
      const said = settingNotChangedMessage(setting, error);
      learn(api.settings()).then(
        (read) => {
          if (read[setting] !== value) tell(said);
        },
        () => {
          tell(said);
        },
      );
    });
  };

  // No `p-0`: Tailwind writes it after `room-under-notices`, and it would take the room away.
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="settings-title"
      style={
        {
          '--notices-height': `${String(room)}px`,
          maxHeight: `calc(100vh - ${String(DIALOG_GAP_PX)}px)`,
        } as CSSProperties
      }
      className="room-under-notices m-auto w-[30rem] max-w-[calc(100vw-2rem)] rounded-2xl bg-surface px-0 pt-0 text-foreground backdrop:bg-overlay"
    >
      <div ref={shown}>
        <div className="flex items-center justify-between py-3 pr-3 pl-6">
          <h2 id="settings-title" className="text-base font-semibold">
            Settings
          </h2>
          <IconButton ref={close} label="Close" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
        <div className="flex flex-col gap-6 px-6 pb-6">
          {settings !== null && (
            <section className="flex flex-col gap-4">
              <Stepper
                label="Simultaneous downloads"
                hint="The others wait in the queue for their turn."
                value={settings.maxConcurrentDownloads}
                {...SETTINGS_LIMITS.maxConcurrentDownloads}
                onChange={(maxConcurrentDownloads) => {
                  change('maxConcurrentDownloads', maxConcurrentDownloads);
                }}
              />
              <Stepper
                label="Connections per download"
                hint="More connections, more speed, as far as the server allows."
                value={settings.connectionsPerDownload}
                {...SETTINGS_LIMITS.connectionsPerDownload}
                onChange={(connectionsPerDownload) => {
                  change('connectionsPerDownload', connectionsPerDownload);
                }}
              />
              <SpeedLimit
                value={settings.speedLimitBytesPerSecond}
                onChange={(speedLimitBytesPerSecond) => {
                  change('speedLimitBytesPerSecond', speedLimitBytesPerSecond);
                }}
              />
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p id={folderLabelId} className="text-sm font-medium">
                    Download folder
                  </p>
                  {/* Written right to left, the box cuts a long path at its start, so that the
                      name just chosen shows (#40); the path inside keeps its own order, and so
                      does its tooltip, which takes the direction of what carries the title. */}
                  <output
                    id={folderPathId}
                    dir="rtl"
                    className="block truncate text-left text-sm text-muted-foreground"
                  >
                    <bdi dir="ltr" title={settings.downloadDirectory}>
                      {settings.downloadDirectory}
                    </bdi>
                  </output>
                  {folderRefused && (
                    <p id={folderRefusalId} role="alert" className="text-sm text-destructive">
                      {FOLDER_REFUSED}
                    </p>
                  )}
                </div>
                {/* Its one word is told what it changes by the setting beside it, and by the
                    refusal while there is one. The margin sets it in the middle of the label and
                    the path, where the refusal does not move it. */}
                {shell !== undefined && (
                  <button
                    type="button"
                    aria-describedby={
                      folderRefused
                        ? `${folderLabelId} ${folderPathId} ${folderRefusalId}`
                        : `${folderLabelId} ${folderPathId}`
                    }
                    className={cn(TEXT_BUTTON, 'mt-1')}
                    onClick={changeFolder}
                  >
                    Change…
                  </button>
                )}
              </div>
              <ThemeChoice
                value={settings.theme}
                onChange={(theme) => {
                  change('theme', theme);
                }}
              />
              {/* Main reads the clipboard: a browser tab has no main to do it. */}
              {shell !== undefined && (
                <SettingSwitch
                  label="Take links from the clipboard"
                  hint="Links to files and videos you copy appear in the list, ready to start."
                  value={settings.watchClipboard}
                  onChange={(watchClipboard) => {
                    change('watchClipboard', watchClipboard);
                  }}
                />
              )}
            </section>
          )}
          <IntegrationsSection open={open} onError={onError} />
          {settings !== null && updatesItself && (
            <SettingSwitch
              label="Beta versions"
              hint="Also update to versions still being tried. Scia updates itself when you quit it."
              value={settings.betaUpdates}
              onChange={(betaUpdates) => {
                change('betaUpdates', betaUpdates);
              }}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-sm text-muted-foreground">Scia {shell?.version ?? 'development'}</p>
            <SupportScia open={open} />
          </div>
        </div>
      </div>
    </dialog>
  );
}

interface StepperProps {
  readonly label: string;
  readonly hint: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly onChange: (value: number) => void;
}

function Stepper({ label, hint, value, min, max, onChange }: StepperProps): ReactNode {
  const labelId = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p id={labelId} className="text-sm font-medium">
          {label}
        </p>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1" role="group" aria-labelledby={labelId}>
        <IconButton
          label="Decrease"
          disabled={value <= min}
          onClick={() => {
            onChange(value - 1);
          }}
        >
          <Minus size={16} aria-hidden="true" />
        </IconButton>
        <output className="w-7 text-center text-[0.9375rem] font-medium tabular-nums">
          {value}
        </output>
        <IconButton
          label="Increase"
          disabled={value >= max}
          onClick={() => {
            onChange(value + 1);
          }}
        >
          <Plus size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}
