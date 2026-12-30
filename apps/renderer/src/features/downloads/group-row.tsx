import type { Download, Group } from '@scia/contracts';
import { SEPARATOR } from '@scia/contracts/locale';
import { DownloadStatus, isUnfinished } from '@scia/core';
import { Bleed, SROnly, Stack, Surface, Text } from '@viraui/react';
import { ChevronRight, Folder, FolderOpen, Pause, Play, RotateCw, Trash2, X } from 'lucide-react';
import { type ReactNode, useCallback, useId, useRef } from 'react';
import { ConfirmButton, type ConfirmButtonHandle } from '@/components/confirm-button.tsx';
import { IconButton } from '@/components/icon-button.tsx';
import { useOnePress } from '@/components/one-press.ts';
import { formatCount } from '@/lib/format.ts';
import { onWaitingButton } from '@/components/waiting-button.ts';
import { useArrival } from './arrival.ts';
import { DownloadRow, type Main, MainAction, type RowActions } from './download-row.tsx';
import { GroupBar } from './group-bar.tsx';
import { groupLine, type LinePart, partText } from './group-line.ts';
import { RowBody } from './row-body.tsx';
import { cardLook, type RowPlace, rowAttributes } from './row-place.ts';

// Each acts on the files of the group it applies to, in one request.
export interface GroupActions {
  readonly pause: (ids: readonly string[]) => void;
  readonly resume: (ids: readonly string[]) => void;
  readonly retry: (ids: readonly string[]) => void;
  // Unfinished bytes go with the files; finished files stay in the folder.
  readonly remove: (ids: readonly string[]) => void;
  // The finished files go to the system's trash, their rows with them; only inside the desktop app.
  readonly trash: ((ids: readonly string[]) => void) | undefined;
  // Only inside the desktop app: a browser tab cannot open a folder.
  readonly openFolder: ((groupId: string) => void) | undefined;
}

interface GroupRowProps {
  readonly place: RowPlace;
  // Each file's place among the group's files, counted from 1.
  readonly placeOfFile: (file: Download, position: number) => RowPlace;
  readonly group: Group;
  readonly files: readonly Download[];
  // The files drawn while it is open: every one, but under a search or a kind (#489). The line,
  // the bar and the group's own actions stay the whole group's.
  readonly shown: readonly Download[];
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly actions: GroupActions;
  readonly rowActions: RowActions;
}

const PAUSE: Main = { label: 'Pause', Icon: Pause, press: 'pause' };
const RESUME: Main = { label: 'Resume', Icon: Play, press: 'resume' };

const idsOf = (files: readonly Download[], ...statuses: DownloadStatus[]): string[] =>
  files.filter((file) => statuses.includes(file.status)).map((file) => file.id);

function Part({ part }: { readonly part: LinePart }): ReactNode {
  if (part.kind === 'failed') {
    return (
      <Text tone="danger" trim={false}>
        {part.text}
      </Text>
    );
  }
  if (part.kind === 'text') return part.text;
  return (
    <>
      <span aria-hidden="true">{partText(part)}</span>
      <SROnly>{`${formatCount(part.done)} of ${formatCount(part.of)} done`}</SROnly>
    </>
  );
}

// The files of one link that opened into several, or of one page (#940), as one row that opens into theirs.
export function GroupRow({
  place,
  placeOfFile,
  group,
  files,
  shown,
  expanded,
  onToggle,
  actions,
  rowActions,
}: GroupRowProps): ReactNode {
  const filesId = useId();
  const arrives = useArrival(place);
  const nameId = useId();
  const lineId = useId();
  const disclosure = useRef<HTMLButtonElement>(null);
  const fileList = useRef<HTMLElement>(null);
  const remove = useRef<ConfirmButtonHandle>(null);
  const togglePress = useOnePress();
  const retryPress = useOnePress();
  const folderPress = useOnePress();

  // Read as a control leaves, before it is taken out of the page: Remove, always there, takes a
  // focus it held, and a focus that went elsewhere meanwhile is not moved.
  const handOnToRemove = useCallback((node: HTMLSpanElement | null) => {
    if (node === null) return undefined;
    return () => {
      if (node.contains(document.activeElement)) remove.current?.focus();
    };
  }, []);

  const toggle = (): void => {
    // The files' rows leave as it collapses: a focus on one of them goes to what collapsed them.
    if (expanded && fileList.current?.contains(document.activeElement) === true) {
      disclosure.current?.focus();
    }
    onToggle();
  };

  const pausing = idsOf(files, DownloadStatus.Queued, DownloadStatus.Downloading);
  const paused = idsOf(files, DownloadStatus.Paused);
  const failed = idsOf(files, DownloadStatus.Failed);
  const main = pausing.length > 0 ? PAUSE : paused.length > 0 ? RESUME : undefined;
  const unfinished = files.filter((file) => isUnfinished(file.status)).length;
  const allCompleted = files.every((file) => file.status === DownloadStatus.Completed);
  const finished = files
    .filter((file) => file.status === DownloadStatus.Completed)
    .map((file) => file.id);
  const { openFolder, trash } = actions;
  // Before a file has bytes on the disk, there is no folder to open.
  const hasFolder = files.some(
    (file) => file.downloadedBytes > 0 || file.status === DownloadStatus.Completed,
  );
  const line = groupLine(files);

  return (
    // The card holds the group's row and, beside it, its files' rows: a row holds no row.
    <Surface
      {...cardLook(place.selected === 'all')}
      className={arrives ? 'arrives' : undefined}
      render={<Stack rowGap="s" />}
      onDoubleClick={(event) => {
        // A double press on a button is that button's, and one on a file is that file's.
        const { target } = event;
        if (!(target instanceof Element)) return;
        if (onWaitingButton(event.currentTarget, event)) return;
        if (target.closest('button') !== null || fileList.current?.contains(target) === true)
          return;
        // The shortcut is one press of the disclosure: the focus goes where the press went.
        disclosure.current?.focus();
        toggle();
      }}
    >
      <Surface
        {...rowAttributes(place, `${nameId} ${lineId}`)}
        aria-expanded={expanded}
        radius="s"
        onKeyDown={(event) => {
          // The row's own keys; its controls' keys are theirs and the list's.
          if (event.target !== event.currentTarget) return;
          const opens = event.key === 'ArrowRight' && !expanded;
          const closes = event.key === 'ArrowLeft' && expanded;
          if (event.key === 'ArrowRight' && expanded) {
            event.preventDefault();
            disclosure.current?.focus();
          } else if (opens || closes || event.key === 'Enter') {
            event.preventDefault();
            if (!event.repeat) toggle();
          }
        }}
      >
        <RowBody
          place={place}
          icon={Folder}
          nameId={nameId}
          name={group.name}
          lineId={lineId}
          line={line.parts.map((part, index) => (
            // The parts of one line in a fixed order: their places are their keys.
            <span key={index}>
              {index > 0 && SEPARATOR}
              <Part part={part} />
            </span>
          ))}
          wholeLine={line.parts.map(partText).join(SEPARATOR)}
          // A failure's sentence ends with its remedy: it wraps rather than lose it.
          wraps={line.wraps}
          lead={
            <IconButton
              ref={disclosure}
              label="Files"
              aria-expanded={expanded}
              aria-controls={filesId}
              onKeyDown={togglePress.onKeyDown}
              onClick={(event) => {
                if (!togglePress.sawTheOneBefore(event)) toggle();
              }}
            >
              <ChevronRight aria-hidden="true" className="disclosure" />
            </IconButton>
          }
          actions={
            <>
              {main !== undefined && (
                <span ref={handOnToRemove} className="contents">
                  <MainAction
                    action={main}
                    onPress={() => {
                      if (main === PAUSE) actions.pause(pausing);
                      else actions.resume(paused);
                    }}
                  />
                </span>
              )}
              {failed.length > 0 && (
                <span ref={handOnToRemove} className="contents">
                  <IconButton
                    label={`Retry ${formatCount(failed.length)} failed`}
                    onKeyDown={retryPress.onKeyDown}
                    onClick={(event) => {
                      if (!retryPress.sawTheOneBefore(event)) actions.retry(failed);
                    }}
                  >
                    <RotateCw aria-hidden="true" />
                  </IconButton>
                </span>
              )}
              {openFolder !== undefined && hasFolder && (
                <IconButton
                  label="Open folder"
                  onKeyDown={folderPress.onKeyDown}
                  onClick={(event) => {
                    if (!folderPress.sawTheOneBefore(event)) openFolder(group.id);
                  }}
                >
                  <FolderOpen aria-hidden="true" />
                </IconButton>
              )}
              {/* What asks goes to a line of its own together, so that its question stays there. */}
              <Stack direction="row" vAlign="center" columnGap="2xs">
                {trash !== undefined && finished.length > 0 && (
                  <ConfirmButton
                    label="Move to trash"
                    confirmLabel={
                      unfinished > 0
                        ? `Trash ${formatCount(finished.length)}, delete ${formatCount(unfinished)} unfinished`
                        : `Move ${formatCount(finished.length)} to trash`
                    }
                    destructive={unfinished > 0}
                    onConfirm={() => {
                      trash(files.map((file) => file.id));
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </ConfirmButton>
                )}
                <ConfirmButton
                  ref={remove}
                  label="Remove"
                  // Files a press takes away together are not brought back: it always asks.
                  confirmLabel={
                    unfinished > 0
                      ? `Delete ${formatCount(unfinished)} unfinished`
                      : `Remove ${formatCount(files.length)}`
                  }
                  destructive={unfinished > 0}
                  onConfirm={() => {
                    actions.remove(files.map((file) => file.id));
                  }}
                >
                  <X aria-hidden="true" />
                </ConfirmButton>
              </Stack>
            </>
          }
        >
          {!allCompleted && <GroupBar files={files} />}
        </RowBody>
      </Surface>
      <Stack
        ref={fileList}
        role="rowgroup"
        id={filesId}
        aria-label={`Files of ${group.name}`}
        hidden={!expanded}
        // Under the folder's tile and up to its actions, the ground of a selected file wider by
        // its padding on both sides.
        render={<Bleed amount="s" />}
        hPadding={['2xl', 0]}
      >
        {expanded &&
          shown.map((file, index) => (
            <DownloadRow
              key={file.id}
              place={placeOfFile(file, index + 1)}
              download={file}
              actions={rowActions}
            />
          ))}
      </Stack>
    </Surface>
  );
}
