import type { AllCommand } from '@scia/core';
import { Button } from '@viraui/react';
import { type LucideIcon, Pause, Play } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useOnePress } from '@/components/one-press.ts';
import { useSpins } from '@/components/press-spins.ts';

const ICONS: Readonly<Record<AllCommand, LucideIcon>> = { pause: Pause, resume: Play };

// One element whichever of the two it is, as a row's Pause: the focus stays on it, and the second
// click of a double click does not take back the first.
export function PauseAll({
  words,
  command,
  onPress,
}: {
  readonly words: Readonly<Record<AllCommand, string>>;
  readonly command: AllCommand;
  // Settles once the engine has answered, whatever it answered.
  readonly onPress: () => Promise<void>;
}): ReactNode {
  const press = useOnePress();
  const [asking, setAsking] = useState(false);
  const spins = useSpins(asking);
  const word = words[command];
  const Icon = ICONS[command];
  return (
    <Button
      size="s"
      variant="flat"
      addon={<Icon aria-hidden="true" />}
      className="folds"
      data-tip={word}
      disabled={asking}
      loading={spins}
      onKeyDown={press.onKeyDown}
      onClickCapture={press.sawTheOneBefore}
      onClick={(event) => {
        if (press.sawTheOneBefore(event)) return;
        setAsking(true);
        void onPress().finally(() => {
          setAsking(false);
        });
      }}
    >
      {/* Both, one hidden: the button is as wide as the longer, and nothing moves at a press. */}
      {Object.values(words).map((each) => (
        <span key={each} aria-hidden={each !== word || undefined} className="word beside-icon">
          {each}
        </span>
      ))}
    </Button>
  );
}
