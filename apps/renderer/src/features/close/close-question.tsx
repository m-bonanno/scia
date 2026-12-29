import { isCloseQuestion, type CloseChoice, WindowClose } from '@scia/contracts/bridge';
import { Button, Dialog, Stack, Text } from '@viraui/react';
import { type ReactNode, useEffect, useState } from 'react';
import { CheckBox } from '@/components/check-box.tsx';
import { bridge } from '@/lib/bridge.ts';
import { settingNotChangedMessage } from '@/lib/messages.ts';

interface CloseQuestionProps {
  readonly onError: (error: unknown) => void;
  // Told a sentence of its own: a choice that was not remembered.
  readonly tell: (sentence: string) => void;
}

// What the X does, asked of the person until they have an answer remembered (#740). Main says that
// the window was asked to close, and does what is answered; left with no answer, nothing closes.
export function CloseQuestion({ onError, tell }: CloseQuestionProps): ReactNode {
  const [open, setOpen] = useState(false);
  // Kept while the sheet leaves, so that it leaves as it was.
  const [tray, setTray] = useState(true);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    const shell = bridge();
    return shell?.onCloseAsked(() => {
      shell.takeCloseQuestion().then((question) => {
        if (!isCloseQuestion(question)) return;
        setTray(question.tray);
        setOpen(true);
      }, onError);
    });
  }, [onError]);

  const answer = (choice: CloseChoice) => () => {
    setOpen(false);
    bridge()
      ?.closeWindow(choice, remember)
      .catch((error: unknown) => {
        if (remember) tell(settingNotChangedMessage('windowClose', error));
        else onError(error);
      });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      // Not when it is asked: an X pressed again would take the tick away.
      onOpenChangeComplete={(opened) => {
        if (!opened) setRemember(false);
      }}
    >
      <Dialog.Sheet
        title="Close Scia?"
        description={
          tray
            ? 'Downloads go on while Scia is minimized or in the system tray. If you quit, they go on when you open it again.'
            : 'Downloads go on while Scia is minimized. If you quit, they go on when you open it again.'
        }
        showCloseButton
        showHandle={false}
        fitContent
        maxContentWidth="28rem"
      >
        <Stack rowGap="m" hPadding="m" vPadding="s">
          <CheckBox checked={remember} onChange={setRemember}>
            <Text size="s">Remember my choice and don’t ask again</Text>
          </CheckBox>
          <Stack direction="row" wrap columnGap="s" rowGap="s">
            <Button variant="secondary" onClick={answer(WindowClose.Minimize)}>
              Minimize
            </Button>
            {tray && (
              <Button variant="secondary" onClick={answer(WindowClose.Tray)}>
                Keep in the tray
              </Button>
            )}
            <Button variant="secondary" onClick={answer(WindowClose.Quit)}>
              Quit Scia
            </Button>
          </Stack>
        </Stack>
      </Dialog.Sheet>
    </Dialog>
  );
}
