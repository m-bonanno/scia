import { UpdateRestart } from '@scia/contracts/bridge';
import { Button, Elevator, Popover, SROnly, Stack, Surface, Text } from '@viraui/react';
import { CircleArrowUp } from 'lucide-react';
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { useSpins } from '@/components/press-spins.ts';
import { isWindowBlur } from '@/components/window-blur.ts';
import {
  updateFileNotShown,
  updateNotInstalled,
  updateNotRestarted,
  updateQuestion,
  updateWhileDownloading,
} from '@/lib/messages.ts';

interface UpdateOfferProps {
  // The version Scia is.
  readonly version: string;
  // The version a quit would install, as main says it; null when there is none.
  readonly offered: string | null;
  // A quit before could not install the version offered (#455): no restart is offered for it,
  // its file is.
  readonly notInstalled: boolean;
  // Something runs or waits in the list: Scia does not restart then (the owner, #133).
  readonly downloading: boolean;
  // Asks main to restart and install; resolves to what main did (`UpdateRestart`).
  readonly onRestart: () => Promise<unknown>;
  // Asks main to show the downloaded file; resolves to true once main asked the file manager.
  readonly onShowFile: () => Promise<unknown>;
  // Main had nothing to restart for: the offer is gone, and the page asks again.
  readonly onGone: () => void;
  // Where the focus goes when the button and its question leave under it: the page's field.
  readonly home: () => HTMLElement | null;
}

const Asked = {
  Closed: 'closed',
  Question: 'question',
  // Something downloads: the update waits for the quit. It stays this until it is closed — a
  // download that ends must not put "Restart now" where "Close" was.
  Waiting: 'waiting',
  Restarting: 'restarting',
  // Main did not restart, or did not answer.
  NotRestarted: 'not-restarted',
  // A quit before could not install it: its folder, not a restart (#455).
  NotInstalled: 'not-installed',
} as const;
type Asked = (typeof Asked)[keyof typeof Asked];

// Beside the name: the version Scia is, and, once an update is downloaded, a button to it. A press
// asks before restarting; while something downloads it says the update waits for the quit. While
// main restarts, nothing takes the question back: there is no way back from it.
export function UpdateOffer({
  version,
  offered,
  notInstalled,
  downloading,
  onRestart,
  onShowFile,
  onGone,
  home,
}: UpdateOfferProps): ReactNode {
  const [asked, setAsked] = useState<Asked>(Asked.Closed);
  // Main could not show the file: said in the popover until it closes.
  const [notShown, setNotShown] = useState(false);
  const [shownFor, setShownFor] = useState(offered);
  const first = useRef<HTMLButtonElement>(null);
  // The focus was on the button or in its question: when they leave, it goes home.
  const holdsFocus = useRef(false);
  // Each ask to show the file has its turn: an answer for an ask the popover closed on, or for an
  // earlier version, says nothing.
  const showTurn = useRef(0);
  const textId = useId();

  // An offer that leaves takes its question with it, also while main restarts: the next one
  // starts closed. A question that sees a download begin — or opens while one runs — becomes the
  // note.
  if (shownFor !== offered) {
    setShownFor(offered);
    setNotShown(false);
    // What a quit could not install gives way to a newer version: its question starts closed.
    if (offered === null || notInstalled || asked === Asked.NotInstalled) setAsked(Asked.Closed);
  } else if (asked === Asked.Question && downloading) {
    setAsked(Asked.Waiting);
  }
  const open = asked !== Asked.Closed;
  const restarting = asked === Asked.Restarting;
  const spins = useSpins(restarting);

  const close = () => {
    setAsked(Asked.Closed);
    setNotShown(false);
    showTurn.current += 1;
  };

  // A focus a shortcut moves elsewhere, the search or the field, puts the question away: ViraUI
  // closes it for Tab, Escape and a press.
  const focusMoved = useEffectEvent(() => {
    if (!holdsFocus.current && !restarting) close();
  });
  useEffect(() => {
    if (!open) return undefined;
    const heard = () => {
      focusMoved();
    };
    document.addEventListener('focusin', heard);
    return () => {
      document.removeEventListener('focusin', heard);
    };
  }, [open]);

  // The least consequential answer takes the focus as the question opens or changes — a focus
  // still on the button or in its question, not one the person took elsewhere meanwhile.
  useEffect(() => {
    if (asked === Asked.Closed || asked === Asked.Restarting) return;
    if (holdsFocus.current) first.current?.focus();
  }, [asked]);

  // The button leaves with the offer: a focus it held goes home, not to the page's body.
  useLayoutEffect(() => {
    if (offered !== null || !holdsFocus.current) return;
    holdsFocus.current = false;
    home()?.focus();
  }, [offered, home]);

  // A newer offer ends the asks of the one before.
  useLayoutEffect(() => {
    showTurn.current += 1;
  }, [offered]);

  if (offered === null) {
    return (
      <Text
        size="xs"
        tone="muted"
        whiteSpace="nowrap"
        className="no-drag cut-text"
        data-tip={`Scia ${version}`}
      >
        {version}
      </Text>
    );
  }

  const restart = () => {
    if (asked !== Asked.Question) return;
    setAsked(Asked.Restarting);
    // An answer is for the question still waiting on it: one the offer took away meanwhile is not
    // opened again by it.
    const notRestarted = () => {
      setAsked((now) => (now === Asked.Restarting ? Asked.NotRestarted : now));
    };
    onRestart()
      .then((answer) => {
        if (answer === UpdateRestart.Restarting) return;
        if (answer === UpdateRestart.Nothing) {
          setAsked(Asked.Closed);
          onGone();
          return;
        }
        notRestarted();
      })
      .catch(notRestarted);
  };

  const showFile = () => {
    setNotShown(false);
    showTurn.current += 1;
    const turn = showTurn.current;
    const answered = (shown: boolean) => {
      if (turn === showTurn.current) setNotShown(!shown);
    };
    onShowFile().then(
      (shown) => {
        answered(shown === true);
      },
      () => {
        answered(false);
      },
    );
  };

  const text =
    asked === Asked.NotInstalled
      ? updateNotInstalled(offered)
      : asked === Asked.NotRestarted
        ? updateNotRestarted(offered)
        : asked === Asked.Waiting
          ? updateWhileDownloading(offered)
          : updateQuestion(offered);

  // The one the focus goes to: what does the least.
  const back = (
    <Popover.Close
      ref={first}
      aria-describedby={textId}
      render={<Button size="s" variant="flat" disabled={restarting} />}
    >
      {asked === Asked.Question || restarting ? 'Later' : 'Close'}
    </Popover.Close>
  );

  return (
    <Stack
      inline
      minWidth="var(--space-xl)"
      className="no-drag"
      onFocus={() => {
        holdsFocus.current = true;
      }}
      onBlur={(event) => {
        if (!isWindowBlur(event)) holdsFocus.current = false;
      }}
      // A press of Enter moves the focus, or opens the question: its repeats answer nothing.
      onKeyDown={swallowHeldEnter}
    >
      <Popover
        open={open}
        onOpenChange={(opens) => {
          if (restarting) return;
          if (opens) setAsked(notInstalled ? Asked.NotInstalled : Asked.Question);
          else close();
        }}
      >
        <Popover.Trigger
          // Not over its own question.
          data-tip={open ? undefined : `Scia ${version}`}
          aria-description={`Scia ${version}`}
          render={
            <Button
              size="s"
              variant="secondary"
              className="gives-way"
              addon={<CircleArrowUp aria-hidden="true" />}
            />
          }
        >
          {`Update to ${offered}`}
        </Popover.Trigger>
        {/* Its own chrome, for a width of its own: a sentence would make ViraUI's as wide. */}
        <Popover.Sheet unstyled align="start">
          <Elevator resting={1}>
            <Surface
              color={1}
              border="all"
              radius="l"
              hPadding="m"
              vPadding="m"
              render={<Stack rowGap="m" maxWidth="20rem" />}
            >
              <Popover.Title id={textId} render={<Text size="s" render={<p />} />}>
                {text}
              </Popover.Title>
              {/* In the page while the popover says the update was not installed, empty or not: a
              region drawn with its sentence is not heard. */}
              {asked === Asked.NotInstalled && (
                <Text size="s" render={<p role="status" />}>
                  {notShown ? updateFileNotShown(offered) : ''}
                </Text>
              )}
              {/* Said to who does not see the button spin; in the page before its words, as above. */}
              {(asked === Asked.Question || restarting) && (
                <SROnly render={<p role="status" />}>{restarting ? 'Restarting…' : ''}</SROnly>
              )}
              <Stack direction="row" hAlign="end" columnGap="s">
                {back}
                {asked === Asked.NotInstalled && (
                  <Button
                    size="s"
                    variant="primary"
                    className="primary-fill"
                    aria-describedby={textId}
                    onClick={showFile}
                  >
                    Show in folder
                  </Button>
                )}
                {(asked === Asked.Question || restarting) && (
                  <Button
                    size="s"
                    variant="primary"
                    className="primary-fill"
                    aria-describedby={textId}
                    disabled={restarting}
                    loading={spins}
                    onClick={restart}
                  >
                    Restart now
                  </Button>
                )}
              </Stack>
            </Surface>
          </Elevator>
        </Popover.Sheet>
      </Popover>
    </Stack>
  );
}
