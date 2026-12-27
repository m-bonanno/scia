import { Button } from '@viraui/react';
import { type LucideIcon, Pause, Play } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useOnePress } from '@/components/one-press.ts';
import { useSpins } from '@/components/press-spins.ts';
import type { AllCommand } from './all-command.ts';

const DRAWN: Readonly<Record<AllCommand, { readonly word: string; readonly Icon: LucideIcon }>> = {
  pause: { word: 'Pause all', Icon: Pause },
  resume: { word: 'Resume all', Icon: Play },
};

// One element whichever of the two it is, as a row's Pause: the focus stays on it, and the second
// click of a double click does not take back the first.
export function PauseAll({
  command,
  onPress,
}: {
  readonly command: AllCommand;
  // Settles once the engine has answered, whatever it answered.
  readonly onPress: () => Promise<void>;
}): ReactNode {
  const press = useOnePress();
  const [asking, setAsking] = useState(false);
  const spins = useSpins(asking);
  const { word, Icon } = DRAWN[command];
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
      {Object.values(DRAWN).map((each) => (
        <span
          key={each.word}
          aria-hidden={each.word !== word || undefined}
          className="word beside-icon"
        >
          {each.word}
        </span>
      ))}
    </Button>
  );
}
