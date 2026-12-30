import { UpdateCheck, UpdateStage, type UpdateState } from '@scia/contracts/bridge';
import { Button, Text } from '@viraui/react';
import { type ReactNode, useState } from 'react';
import { useOnePress } from '@/components/one-press.ts';
import { useSpins } from '@/components/press-spins.ts';
import {
  CHECKING_FOR_UPDATES,
  UP_TO_DATE,
  updateDownloading,
  updateFound,
  updateNotDownloaded,
  updateReady,
  updateReadyNotInstalled,
  UPDATES_NOT_CHECKED,
} from '@/lib/messages.ts';
import { SettingRow } from './setting-row.tsx';

// What main answered to a press, and what is true of the update, read after it.
export interface CheckedUpdate {
  readonly answer: UpdateCheck;
  readonly update: UpdateState;
}

interface UpdateRowProps {
  readonly update: UpdateState;
  readonly betaUpdates: boolean;
  // Never rejects: a check that could not be asked is one that failed.
  readonly check: () => Promise<CheckedUpdate>;
}

interface Said {
  readonly text: string;
  readonly tone: 'muted' | 'danger';
}

const muted = (text: string): Said => ({ text, tone: 'muted' });
const danger = (text: string): Said => ({ text, tone: 'danger' });
const NOTHING = muted('');

// What Settings knows of a version, to tell when it changed.
function keyOf({ coming, offered }: UpdateState): string {
  return JSON.stringify([coming?.version, coming?.stage, offered]);
}

function ofVersion({ coming, offered, notInstalled }: UpdateState): Said | null {
  if (coming !== null) {
    if (coming.stage === UpdateStage.Waiting) return muted(updateFound(coming.version));
    if (coming.stage === UpdateStage.Downloading) return muted(updateDownloading(coming.version));
    return danger(updateNotDownloaded(coming.version));
  }
  if (offered === null) return null;
  return offered === notInstalled
    ? danger(updateReadyNotInstalled(offered))
    : muted(updateReady(offered));
}

// Looks for a new version at a press, and says what is true of the update (#916).
export function UpdateRow({ update, betaUpdates, check }: UpdateRowProps): ReactNode {
  const press = useOnePress();
  const [asking, setAsking] = useState(false);
  const spins = useSpins(asking);
  const key = keyOf(update);
  // The answer to the last press, and what was known of a version as it came: once that changes the
  // answer is forgotten, for the version may be again what it was.
  const [last, setLast] = useState<{ readonly answer: UpdateCheck; readonly key: string } | null>(
    null,
  );
  if (last !== null && last.key !== key) setLast(null);
  // No version to take is true of the releases that were asked for.
  const [betasBefore, setBetasBefore] = useState(betaUpdates);
  if (betasBefore !== betaUpdates) {
    setBetasBefore(betaUpdates);
    if (last?.answer === UpdateCheck.UpToDate) setLast(null);
  }
  // A download that had failed before Settings opened belongs to another visit.
  const [failedBefore, setFailedBefore] = useState(
    update.coming?.stage === UpdateStage.Failed ? key : null,
  );
  if (failedBefore !== null && failedBefore !== key) setFailedBefore(null);

  const said = (): Said => {
    if (asking) return muted(CHECKING_FOR_UPDATES);
    if (last?.answer === UpdateCheck.Failed) return danger(UPDATES_NOT_CHECKED);
    const version = failedBefore === key ? null : ofVersion(update);
    if (version !== null) return version;
    return last?.answer === UpdateCheck.UpToDate ? muted(UP_TO_DATE) : NOTHING;
  };
  const { text, tone } = said();
  return (
    <SettingRow
      label="Updates"
      wraps
      below={
        // In the page before its words: a region drawn with them is not heard.
        <Text size="s" tone={tone} render={<p role="status" />}>
          {text}
        </Text>
      }
    >
      <Button
        size="s"
        variant="secondary"
        disabled={asking}
        loading={spins}
        onKeyDown={press.onKeyDown}
        onClickCapture={press.sawTheOneBefore}
        onClick={(event) => {
          if (press.sawTheOneBefore(event)) return;
          setAsking(true);
          void check()
            .then(({ answer, update: known }) => {
              setLast({ answer, key: keyOf(known) });
              if (answer !== UpdateCheck.Failed) setFailedBefore(null);
            })
            .finally(() => {
              setAsking(false);
            });
        }}
      >
        Check for updates
      </Button>
    </SettingRow>
  );
}
