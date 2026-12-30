import { type Bundle, SERVICE_NAME } from '@scia/contracts';
import { BundleStatus } from '@scia/core';
import { Bleed, Button, Fieldset, Stack, Surface, Text } from '@viraui/react';
import { FolderOpen, RotateCw, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { CheckBox } from '@/components/check-box.tsx';
import { CutText } from '@/components/cut-text.tsx';
import { IconButton } from '@/components/icon-button.tsx';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { useGridTabIndex } from '@/components/in-grid.ts';
import { useOnePress } from '@/components/one-press.ts';
import { useSpins } from '@/components/press-spins.ts';
import { UnmeasuredBar } from '@/components/unmeasured-bar.tsx';
import { formatBytes } from '@/lib/format.ts';
import { aPageFrom } from './a-page.ts';
import { useArrival } from './arrival.ts';
import { bundleLine } from './bundle-line.ts';
import { countOf } from './selection-status.ts';
import { RowBody } from './row-body.tsx';
import { cardLook, type RowPlace, rowAttributes } from './row-place.ts';

const BOX = '[role="checkbox"]';

export interface BundleActions {
  // The files chosen, by their place in the list, become downloads: whether the engine took them.
  readonly start: (id: string, files: readonly number[]) => Promise<boolean>;
  readonly retry: (id: string) => void;
  // Scia forgets the link, and the files it listed.
  readonly remove: (id: string) => void;
}

interface BundleRowProps {
  readonly place: RowPlace;
  readonly bundle: Bundle;
  readonly actions: BundleActions;
}

const SERVICE = SERVICE_NAME.alldebrid;

// A link that opens into several files (#181): one row while the service is asked, then its files
// to tick — all ticked — until the person downloads the ones they kept; then it leaves the list and
// they are there instead.
export function BundleRow({ place, bundle, actions }: BundleRowProps): ReactNode {
  const { id } = bundle;
  const arrives = useArrival(place);
  const nameId = useId();
  const lineId = useId();
  const failed = bundle.status === BundleStatus.Failed;
  const retryPress = useOnePress();
  const removePress = useOnePress();
  // Retry leaves the row under its own press: the focus goes to Remove, which stays.
  const remove = useRef<HTMLButtonElement>(null);
  return (
    <Surface
      {...rowAttributes(place, `${nameId} ${lineId}`)}
      {...cardLook(place.selected === 'all')}
      className={arrives ? 'arrives' : undefined}
    >
      <RowBody
        place={place}
        icon={FolderOpen}
        nameId={nameId}
        name={bundle.name}
        lineId={lineId}
        line={bundleLine(bundle)}
        failed={failed}
        // What the list leaves out, it alone says (the designer, #263).
        wraps
        actions={
          <>
            {failed && (
              <IconButton
                label="Retry"
                onKeyDown={retryPress.onKeyDown}
                onClick={(event) => {
                  if (retryPress.sawTheOneBefore(event)) return;
                  if (event.currentTarget === document.activeElement) remove.current?.focus();
                  actions.retry(id);
                }}
              >
                <RotateCw aria-hidden="true" />
              </IconButton>
            )}
            <IconButton
              ref={remove}
              label="Remove"
              onKeyDown={removePress.onKeyDown}
              onClick={(event) => {
                if (!removePress.sawTheOneBefore(event)) actions.remove(id);
              }}
            >
              <X aria-hidden="true" />
            </IconButton>
          </>
        }
      >
        {bundle.status === BundleStatus.Opening && <UnmeasuredBar label={`Opened by ${SERVICE}`} />}
        {bundle.status === BundleStatus.Choosing && (
          <FileChoice bundle={bundle} start={actions.start} />
        )}
      </RowBody>
    </Surface>
  );
}

function FileChoice({
  bundle,
  start,
}: {
  readonly bundle: Bundle;
  readonly start: BundleActions['start'];
}): ReactNode {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(
    () => new Set(bundle.files.map((_, index) => index)),
  );
  // The choice on its way to the engine: held as it was sent until a refusal gives it back. Taken,
  // the row leaves with the next list.
  const [sent, setSent] = useState(false);
  const spins = useSpins(sent);
  const downloadPress = useOnePress();
  const download = useRef<HTMLButtonElement>(null);
  const tabIndex = useGridTabIndex();
  const all = ticked.size === bundle.files.length;
  const none = ticked.size === 0;
  return (
    <Fieldset
      aria-label={`Files of ${bundle.name}`}
      onKeyDown={(event) => {
        const { target, currentTarget } = event;
        if (!(target instanceof HTMLElement)) return;
        const isDownload = target === download.current;
        if (!isDownload && !target.matches(BOX)) return;
        const modified = event.shiftKey || event.ctrlKey || event.altKey || event.metaKey;
        const paging = !modified && (event.key === 'PageUp' || event.key === 'PageDown');
        if (!paging && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        // Up from Download is the last box; its other keys are the list's, as any control's.
        if (isDownload && (event.key !== 'ArrowUp' || modified)) return;
        // Kept from the list, which would leave the row.
        event.preventDefault();
        const boxes = [...currentTarget.querySelectorAll<HTMLElement>(BOX)];
        const at = isDownload ? boxes.length : boxes.indexOf(target);
        const beyond = event.key.endsWith('Down')
          ? boxes.slice(at + 1)
          : boxes.slice(0, at).reverse();
        const to = paging ? aPageFrom(target, beyond) : beyond[0];
        if (to === undefined) {
          // A held key stops at the last box: from Download its repeats would run into the rows below.
          if (event.key === 'ArrowDown' && !modified && !event.repeat) download.current?.focus();
          return;
        }
        to.focus({ preventScroll: paging });
        // Inside the scroller, the box and its outline, which its line's padding holds, in sight.
        to.closest('[data-line]')?.scrollIntoView({ block: 'nearest' });
      }}
    >
      {bundle.files.length > 1 && (
        <CheckBox
          checked={all}
          mixed={!all && !none}
          held={sent}
          onChange={(on) => {
            setTicked(on ? new Set(bundle.files.map((_, index) => index)) : new Set());
          }}
        >
          <Text size="s" weight="semibold">
            All files
          </Text>
        </CheckBox>
      )}
      {/* Room on every side for the boxes' focus outline, which the scroller would cut. */}
      <Bleed amount="xs">
        <ScrollRoom
          scrollbarOverlay={false}
          style={{ display: 'flex', flexDirection: 'column', maxBlockSize: '15rem' }}
        >
          <Stack hPadding="xs" vPadding="2xs">
            {bundle.files.map((file, index) => (
              <CheckBox
                // The service's order is the files' identity: two may share a name.
                key={index}
                checked={ticked.has(index)}
                held={sent}
                onChange={(on) => {
                  setTicked((before) => {
                    const next = new Set(before);
                    if (on) next.add(index);
                    else next.delete(index);
                    return next;
                  });
                }}
              >
                {file.name === null ? (
                  <CutText tone="muted">Named when it starts</CutText>
                ) : (
                  <CutText dir="auto">{file.name}</CutText>
                )}
                {file.size !== null && (
                  <Text size="s" trim={false} tone="muted" whiteSpace="nowrap">
                    {formatBytes(file.size)}
                  </Text>
                )}
              </CheckBox>
            ))}
          </Stack>
        </ScrollRoom>
      </Bleed>
      <Stack direction="row" hAlign="end" vPadding={['s', 0]}>
        <Button
          ref={download}
          size="s"
          variant="primary"
          tabIndex={tabIndex}
          aria-disabled={none || sent ? true : undefined}
          loading={spins}
          onKeyDown={downloadPress.onKeyDown}
          onClickCapture={downloadPress.sawTheOneBefore}
          onClick={(event) => {
            if (downloadPress.sawTheOneBefore(event) || none || sent) return;
            setSent(true);
            void start(
              bundle.id,
              [...ticked].sort((a, b) => a - b),
            ).then((started) => {
              if (!started) setSent(false);
            });
          }}
        >
          {none ? 'Download' : `Download ${countOf(ticked.size, 'file')}`}
        </Button>
      </Stack>
    </Fieldset>
  );
}
