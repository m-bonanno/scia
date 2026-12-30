import type { Download } from '@scia/contracts';
import { DownloadStatus, FileKind, isUnfinished } from '@scia/core';
import { Surface } from '@viraui/react';
import {
  AppWindow,
  ExternalLink,
  File,
  FileArchive,
  FileText,
  Film,
  Flag,
  FolderOpen,
  Image,
  type LucideIcon,
  Music,
  Pause,
  Play,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { memo, type ReactNode, useCallback, useId, useLayoutEffect, useRef } from 'react';
import { ConfirmButton, type ConfirmButtonHandle } from '@/components/confirm-button.tsx';
import { IconButton } from '@/components/icon-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { onWaitingButton } from '@/components/waiting-button.ts';
import { useArrival } from './arrival.ts';
import { RowBody } from './row-body.tsx';
import { cardLook, type RowPlace, rowAttributes } from './row-place.ts';
import { SegmentBar } from './segment-bar.tsx';
import { shownName } from './shown-name.ts';
import { statusLine, statusLineWraps } from './status-line.ts';

const KIND_ICON: Readonly<Record<FileKind, LucideIcon>> = {
  video: Film,
  audio: Music,
  image: Image,
  archive: FileArchive,
  document: FileText,
  program: AppWindow,
  other: File,
};

export interface RowActions {
  // A link taken from the clipboard, or added without starting, waits for this press.
  readonly start: (id: string) => void;
  // A queued download starts at once, the one started last sent back to make room (#492).
  readonly startNow: (id: string) => void;
  readonly pause: (id: string) => void;
  readonly resume: (id: string) => void;
  // Unfinished bytes go with the row; a finished file stays where it is.
  readonly remove: (id: string) => void;
  // A finished file goes to the system's trash, its row with it; only inside the desktop app.
  readonly trash: ((id: string) => void) | undefined;
  // Only inside the desktop app: a browser tab cannot open a folder.
  readonly reveal: ((id: string) => void) | undefined;
  readonly open: ((id: string) => void) | undefined;
  // Of one that has not begun, from the row's menu: main shows the system's folder dialog (#39).
  readonly chooseFolder: ((id: string) => void) | undefined;
  // Bytes per second, null for none: one download's own, from the row's menu (#42).
  readonly limitSpeed: (id: string, limit: number | null) => void;
  // Of a failed download: main opens the form in the person's browser.
  readonly reportProblem: ((id: string) => void) | undefined;
}

export interface Main {
  readonly label: string;
  readonly Icon: LucideIcon;
  readonly press: 'start' | 'pause' | 'resume';
}

// The one thing a row does next, in one place: a press that changes the row's state changes this
// button, and leaves the focus on it.
const MAIN: Readonly<Record<DownloadStatus, Main | undefined>> = {
  ready: { label: 'Start', Icon: Play, press: 'start' },
  queued: { label: 'Pause', Icon: Pause, press: 'pause' },
  downloading: { label: 'Pause', Icon: Pause, press: 'pause' },
  paused: { label: 'Resume', Icon: Play, press: 'resume' },
  failed: { label: 'Retry', Icon: RotateCw, press: 'resume' },
  completed: undefined,
};

// Beside a queued row's Pause: "Start" is a ready row's, which only queues it (#492).
const START_NOW = { label: 'Start now', Icon: Play } as const;

const REPORT = { label: 'Report a problem', Icon: Flag } as const;

// One element whatever it says, so that the focus stays on it and the second click of a double
// click — which may land after the state, and the button, changed — is not a press of its own.
export function MainAction({
  action,
  onPress,
}: {
  readonly action: Pick<Main, 'label' | 'Icon'>;
  readonly onPress: () => void;
}): ReactNode {
  const press = useOnePress();
  return (
    <IconButton
      label={action.label}
      onKeyDown={press.onKeyDown}
      onClick={(event) => {
        if (!press.sawTheOneBefore(event)) onPress();
      }}
    >
      <action.Icon aria-hidden="true" />
    </IconButton>
  );
}

interface DownloadRowProps {
  readonly place: RowPlace;
  readonly download: Download;
  readonly actions: RowActions;
}

// The engine sends the whole list again four times a second, most of it as it was.
function isSame(before: DownloadRowProps, after: DownloadRowProps): boolean {
  return (
    before.actions === after.actions &&
    before.place.rowRef === after.place.rowRef &&
    JSON.stringify([before.place, before.download]) ===
      JSON.stringify([after.place, after.download])
  );
}

export const DownloadRow = memo(function DownloadRow({
  place,
  download,
  actions,
}: DownloadRowProps) {
  const { id, status } = download;
  const completed = status === DownloadStatus.Completed;
  const main = MAIN[status];
  const program = download.kind === FileKind.Program;
  const { open, reveal, reportProblem, trash } = actions;
  const openButton = useRef<ConfirmButtonHandle>(null);
  const nameId = useId();
  const lineId = useId();
  // Nothing is lost with a download that has no byte and is not running: it goes at one press. A
  // running one may get its first byte under the press.
  const asksToDelete =
    isUnfinished(status) && (download.downloadedBytes > 0 || status === DownloadStatus.Downloading);
  // A file of a group, inside the group's card: the card's ground is the group's.
  const nested = place.level === 2;
  const arrives = useArrival(place);
  const selected = place.selected === 'all';
  // Read as the main action leaves, before it is taken out of the page: its row, which stays,
  // takes a focus it held once the change is drawn, if the focus went nowhere since.
  const focusedRowOfMain = useRef<HTMLElement | null>(null);
  const handOnToRow = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) return undefined;
    return () => {
      if (node.contains(document.activeElement)) {
        focusedRowOfMain.current = node.closest<HTMLElement>('[role="row"]');
      }
    };
  }, []);
  useLayoutEffect(() => {
    const row = focusedRowOfMain.current;
    focusedRowOfMain.current = null;
    if (document.activeElement === null || document.activeElement === document.body) row?.focus();
  });

  return (
    <Surface
      {...rowAttributes(place, `${nameId} ${lineId}`)}
      {...(nested
        ? { ...(selected && { color: 2 }), radius: 's', hPadding: 's', vPadding: 's' }
        : cardLook(selected))}
      className={arrives && !nested ? 'arrives' : undefined}
      onDoubleClick={(event) => {
        // A double press on one of the row's buttons is that button's, not the row's.
        if (event.target instanceof Element && event.target.closest('button') !== null) return;
        if (onWaitingButton(event.currentTarget, event)) return;
        // The shortcut is one press of "Open", whatever that press does: it opens a file, and
        // asks before a program. It never answers: a second double click runs nothing.
        openButton.current?.press();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || event.key !== 'Enter') return;
        event.preventDefault();
        // Enter on a finished file's row is one press of its "Open", as a double click is.
        if (!event.repeat) openButton.current?.press();
      }}
    >
      <RowBody
        place={place}
        icon={download.folder ? FolderOpen : KIND_ICON[download.kind]}
        nameId={nameId}
        name={shownName(download)}
        lineId={lineId}
        line={statusLine(download)}
        failed={status === DownloadStatus.Failed}
        wraps={statusLineWraps(download)}
        actions={
          <>
            {status === DownloadStatus.Queued && (
              // Leaving under the focus as the download starts, it hands the focus to its row: a
              // second Enter on the Pause beside it would pause what was just started.
              <span className="contents" ref={handOnToRow}>
                <MainAction
                  action={START_NOW}
                  onPress={() => {
                    actions.startNow(id);
                  }}
                />
              </span>
            )}
            {main !== undefined && (
              <span className="contents" ref={handOnToRow}>
                <MainAction
                  action={main}
                  onPress={() => {
                    actions[main.press](id);
                  }}
                />
              </span>
            )}
            {status === DownloadStatus.Failed && reportProblem !== undefined && (
              <span className="contents" ref={handOnToRow}>
                <MainAction
                  action={REPORT}
                  onPress={() => {
                    reportProblem(id);
                  }}
                />
              </span>
            )}
            {completed && open !== undefined && (
              <ConfirmButton
                ref={openButton}
                label="Open"
                // A program is what its system runs at a press: the button asks once more.
                confirmLabel={program ? 'Run' : undefined}
                onConfirm={() => {
                  open(id);
                }}
              >
                <ExternalLink aria-hidden="true" />
              </ConfirmButton>
            )}
            {completed && reveal !== undefined && (
              <IconButton
                label="Show in folder"
                onClick={() => {
                  reveal(id);
                }}
              >
                <FolderOpen aria-hidden="true" />
              </IconButton>
            )}
            {completed && trash !== undefined && (
              <ConfirmButton
                label="Move to trash"
                confirmLabel="Move file to trash"
                onConfirm={() => {
                  trash(id);
                }}
              >
                <Trash2 aria-hidden="true" />
              </ConfirmButton>
            )}
            <ConfirmButton
              label={
                asksToDelete
                  ? 'Cancel and delete'
                  : completed || status === DownloadStatus.Ready
                    ? 'Remove from list'
                    : 'Remove'
              }
              confirmLabel={asksToDelete ? 'Delete' : undefined}
              destructive
              onConfirm={() => {
                actions.remove(id);
              }}
            >
              <X aria-hidden="true" />
            </ConfirmButton>
          </>
        }
      >
        {!completed && <SegmentBar download={download} />}
      </RowBody>
    </Surface>
  );
}, isSame);
