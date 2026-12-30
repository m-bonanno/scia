import {
  ApiErrorCode,
  type Integration,
  type IntegrationCode,
  IntegrationCodeFailure,
  IntegrationCodeStatus,
} from '@scia/contracts';
import { Button, SROnly, Stack, Text, Textfield } from '@viraui/react';
import {
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { useSpins } from '@/components/press-spins.ts';
import { api, ApiError } from '@/lib/api.ts';
import { bridge } from '@/lib/bridge.ts';
import { formatDuration } from '@/lib/format.ts';
import {
  codeFailedMessage,
  codeNotGivenMessage,
  connectFailureMessage,
  errorMessage,
  keyNotReadMessage,
  SERVICE_NAME,
  serviceTroubleMessage,
} from '@/lib/messages.ts';
import { SettingsSection } from './settings-section.tsx';
import type { KeptServices } from './use-kept-services.ts';

interface IntegrationsSectionProps {
  readonly services: KeptServices;
  readonly onError: (error: unknown) => void;
}

// Mounted at each visit: the services are read again, and nothing of the visit before — a key half
// typed, a refusal — is there.
export function IntegrationsSection({
  services: { integrations, setIntegrations, left, setLeft },
  onError,
}: IntegrationsSectionProps): ReactNode {
  useEffect(() => {
    let current = true;
    api
      .integrations()
      .then((listed) => {
        if (current) setIntegrations(listed);
      })
      .catch(onError);
    return () => {
      current = false;
    };
  }, [setIntegrations, onError]);

  if (integrations === null) return null;
  return (
    <SettingsSection title="Integrations">
      <Stack rowGap="m" hPadding={[0, 0]} expandChildren render={<ul />}>
        {integrations.map((integration) => (
          <IntegrationRow
            key={integration.id}
            integration={integration}
            leftCode={left.get(integration.id)}
            onLeave={(code) => {
              setLeft((before) => {
                const after = new Map(before);
                if (code === undefined) after.delete(integration.id);
                else after.set(integration.id, code);
                return after;
              });
            }}
            onChange={(changed) => {
              setIntegrations((listed) =>
                (listed ?? []).map((other) => (isSameService(other, changed) ? changed : other)),
              );
            }}
          />
        ))}
      </Stack>
    </SettingsSection>
  );
}

// Another word than the one at rest, or a screen reader would not hear that it asks.
const DISCONNECT_NOW = 'Disconnect now';

// While a code waits to be confirmed on the service's site, the engine is asked this often what
// became of it: the engine itself asks the service every five seconds.
export const CODE_READ_MS = 2000;

// Where the code is confirmed, as a person would type it: the site and the page, no query.
function placeOf(code: IntegrationCode): string {
  const page = URL.parse(code.url);
  return page === null ? code.url : `${page.host}${page.pathname.replace(/\/$/, '')}`;
}

// Asked of two ids as text: with one service known, their type alone would say yes.
function isSameService(one: { readonly id: string }, other: { readonly id: string }): boolean {
  return one.id === other.id;
}

// A connection the system kept no key for leaves nothing kept, the key it could not read back
// included (#247): only the engine knows, for the removal can be refused too.
async function readService(id: Integration['id']): Promise<Integration | undefined> {
  return (await api.integrations()).find((other) => isSameService(other, { id }));
}

function accountLine(integration: Integration): string {
  if (!integration.connected) return 'Not connected';
  return integration.account === null ? 'Connected' : `Connected as ${integration.account.name}`;
}

interface IntegrationRowProps {
  readonly integration: Integration;
  // The code this row left on screen, waiting, at the visit before: drawn again from the start
  // while its time has not run out, and asked about at once.
  readonly leftCode: IntegrationCode | undefined;
  // The row leaves the page: with the code it shows while that code waits, which the engine goes on
  // waiting for (#146), else with none.
  readonly onLeave: (code: IntegrationCode | undefined) => void;
  readonly onChange: (integration: Integration) => void;
}

function IntegrationRow({
  integration,
  leftCode,
  onLeave,
  onChange,
}: IntegrationRowProps): ReactNode {
  const { id } = integration;
  const name = SERVICE_NAME[id];
  // A code left at the visit before whose time has not run out: the engine may still wait for it.
  const [resumed] = useState(() =>
    leftCode !== undefined && Date.parse(leftCode.expiresAt) > Date.now() ? leftCode : undefined,
  );
  // A code to confirm on the service's site is the main way to connect; a key is the other (#136).
  const [mode, setMode] = useState<'idle' | 'code' | 'key'>(
    resumed === undefined ? 'idle' : 'code',
  );
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<IntegrationCode | null>(resumed ?? null);
  const [asking, setAsking] = useState(false);
  // A disconnection is on its way: no way to connect opens before it answers, so that a refusal
  // that comes back is said by the row, never by a form or a code opened meanwhile.
  const [disconnecting, setDisconnecting] = useState(false);
  const checkSpins = useSpins(busy);
  const askSpins = useSpins(asking);
  const [refusal, setRefusal] = useState<string | null>(null);
  // What went wrong describes the control it is about, for who comes back to it (#289).
  const refusalId = useId();
  const notReadId = useId();
  const whyConnect = integration.keyNotRead ? notReadId : undefined;
  // Whose the refusal is, while no way to connect is open: the code's button's, or Disconnect's.
  const [refused, setRefused] = useState<'connect-code' | 'disconnect'>('connect-code');
  const whyRefused = (control: typeof refused) =>
    refusal !== null && refused === control ? refusalId : undefined;
  // The live line gets its words only once it was drawn empty: a region that arrives already
  // holding them, as the code left waiting does at Settings' reopening, is not heard (#336). A
  // click opens Settings, and React runs the effects of that render before the browser paints, so
  // the words wait for a frame drawn.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setDrawn(true);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const entering = mode === 'key';
  const keyForm = useRef<HTMLFormElement>(null);
  // Its buttons too, and what was refused: the focus brings the field alone into sight (#564).
  useEffect(() => {
    if (entering) keyForm.current?.scrollIntoView({ block: 'nearest' });
  }, [entering, refusal]);
  // Set when what the focus is on is about to leave the page: the control named here takes the
  // focus as it arrives.
  const handFocusOn = useRef<FocusTarget | null>(null);
  // The engine holds a code for this row, or is being asked for one.
  const holdsCode = useRef(resumed !== undefined);
  // A code drawn again is asked about at once: it may have connected, or failed, meanwhile.
  const readAtOnce = useRef(resumed !== undefined);
  // Moved on whenever the person leaves the code — Cancel, "Use an API key", Settings closed — and
  // at every new ask: an answer to an ask that is no longer the last one is not shown.
  const askTurn = useRef(0);
  const row = useRef<HTMLDivElement>(null);
  // Only a focus that is on what leaves is handed on: one that went elsewhere stays there.
  const focusIsHere = () => row.current?.contains(document.activeElement) ?? false;
  const handFocusTo = (target: FocusTarget) => {
    handFocusOn.current = focusIsHere() ? target : null;
  };
  const takeFocus = (target: FocusTarget) => (control: { focus(): void } | null) => {
    if (control === null || handFocusOn.current !== target) return;
    handFocusOn.current = null;
    control.focus();
  };

  // What a reading of the code says, with what the row knows now, not when the wait began.
  const learnCode = useEffectEvent((now: IntegrationCode, service: Integration | undefined) => {
    if (now.status === IntegrationCodeStatus.Connected) {
      holdsCode.current = false;
      handFocusTo('disconnect');
      setMode('idle');
      setCode(null);
      if (service !== undefined) onChange(service);
      return;
    }
    if (now.status === IntegrationCodeStatus.Failed) {
      // A sentence about the page not opened is not true of a code that no longer connects.
      setRefusal(null);
      if (service !== undefined) onChange(service);
    }
    setCode(now);
  });
  // An engine that no longer knows the code — it was started again — has none to wait for.
  // Anything else is an engine that is restarting: the next reading tells.
  const codeNotRead = useEffectEvent((error: unknown) => {
    if (!(error instanceof ApiError && error.status === 404)) return;
    setRefusal(null);
    setCode((shown) =>
      shown === null
        ? null
        : {
            ...shown,
            status: IntegrationCodeStatus.Failed,
            failure: IntegrationCodeFailure.Expired,
          },
    );
  });

  const waiting = mode === 'code' && code?.status === IntegrationCodeStatus.Waiting;

  // Settings closed, or the row left: a code on screen that waits is waited for by the engine as long
  // as it works, and confirmed later it connects (#146); one still being asked for, which nobody has
  // seen, or one that failed, is forgotten.
  const leaveRow = useEffectEvent(() => {
    askTurn.current += 1;
    onLeave(waiting ? code : undefined);
    if (!waiting && holdsCode.current) void api.cancelIntegrationCode(id).catch(() => undefined);
  });
  useEffect(
    () => () => {
      leaveRow();
    },
    [],
  );
  useEffect(() => {
    if (!waiting) return undefined;
    let current = true;
    // Read through a function: the flag changes in a callback, after an await.
    const gone = () => !current;
    const read = async () => {
      const now = await api.integrationCode(id);
      const service =
        now.status === IntegrationCodeStatus.Connected
          ? await readService(id)
          : now.failure === IntegrationCodeFailure.KeyNotKept
            ? await readService(id).catch(() => undefined)
            : undefined;
      if (!gone()) learnCode(now, service);
    };
    const readNow = () => {
      read().catch((error: unknown) => {
        if (!gone()) codeNotRead(error);
      });
    };
    if (readAtOnce.current) {
      readAtOnce.current = false;
      readNow();
    }
    const timer = setInterval(readNow, CODE_READ_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [waiting, id]);

  const startCode = () => {
    if (asking || disconnecting) return;
    askTurn.current += 1;
    const turn = askTurn.current;
    // From the moment it is asked for, the engine may hold a code: leaving cancels it.
    holdsCode.current = true;
    setAsking(true);
    setRefusal(null);
    api
      .startIntegrationCode(id)
      .then((given) => {
        if (turn !== askTurn.current) {
          // The person left while it came: the engine is told to forget it — that code, by
          // name, so that a newer one is not forgotten with it.
          void api.cancelIntegrationCode(id, given.code).catch(() => undefined);
          return;
        }
        handFocusTo('code-action');
        setCode(given);
        setMode('code');
      })
      .catch((error: unknown) => {
        if (turn !== askTurn.current) return;
        holdsCode.current = false;
        setRefused('connect-code');
        setRefusal(codeNotGivenMessage(error, id));
      })
      .finally(() => {
        if (turn === askTurn.current) setAsking(false);
      });
  };

  // The person leaves the code, shown or still coming: the engine forgets it.
  const leaveCode = () => {
    askTurn.current += 1;
    setAsking(false);
    if (holdsCode.current) void api.cancelIntegrationCode(id).catch(() => undefined);
    holdsCode.current = false;
    setCode(null);
    setRefusal(null);
  };

  const cancelCode = () => {
    leaveCode();
    handFocusOn.current = 'connect-code';
    setMode('idle');
  };

  const openCodePage = (shown: IntegrationCode) => {
    setRefusal(null);
    bridge()
      ?.openCodePage(id)
      .catch(() => {
        // Main says only that it failed: the browser, or an engine that no longer has the code.
        setRefusal(`Scia could not open the page. Go to ${placeOf(shown)} and enter the code.`);
      });
  };

  const connect = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Enter in the field while the key is checked: the button that would send it does nothing.
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    api
      .connectIntegration(id, apiKey)
      .then((connected) => {
        handFocusTo('disconnect');
        setMode('idle');
        setApiKey('');
        onChange(connected);
      })
      .catch(async (error: unknown) => {
        if (error instanceof ApiError && error.code === ApiErrorCode.KeyNotKept) {
          const service = await readService(id).catch(() => undefined);
          if (service !== undefined) onChange(service);
        }
        setRefusal(connectFailureMessage(error, id));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const disconnect = () => {
    setRefusal(null);
    setDisconnecting(true);
    api
      .disconnectIntegration(id)
      .then(() => {
        handFocusTo('connect-code');
        onChange({ id, connected: false, account: null, failure: null, keyNotRead: false });
      })
      .catch((error: unknown) => {
        setRefused('disconnect');
        setRefusal(errorMessage(error));
      })
      .finally(() => {
        setDisconnecting(false);
      });
  };

  const alert = refusal !== null && (
    <Text size="s" tone="danger" render={<p id={refusalId} role="alert" />}>
      {refusal}
    </Text>
  );

  return (
    // Most presses here move the focus — to the code's buttons, to Cancel, back to the row:
    // Enter held on one would press the next (#136).
    <Stack ref={row} rowGap="m" expandChildren onKeyDown={swallowHeldEnter} render={<li />}>
      {/* With the page enlarged the ways to connect, and "Disconnect", go under the name. */}
      <Stack direction="row" wrap hAlign="space-between" vAlign="center" columnGap="m" rowGap="s">
        <Stack
          rowGap="s"
          minWidth="0"
          // What the service said of the account wraps beside "Disconnect", not above it.
          className={integration.connected ? 'row-words' : undefined}
        >
          <Text size="s" weight="semibold" render={<p />}>
            {name}
          </Text>
          <Text size="s" tone="muted" render={<p role="status" />}>
            {accountLine(integration)}
          </Text>
          {integration.connected && integration.failure !== null && (
            <Text size="s" tone="danger" render={<p />}>
              {serviceTroubleMessage(integration.failure, id)}
            </Text>
          )}
        </Stack>
        {integration.connected ? (
          <ConfirmButton
            ref={takeFocus('disconnect')}
            shape="word"
            // The key is removed from this computer: it asks once more.
            confirmLabel={DISCONNECT_NOW}
            describedBy={whyRefused('disconnect')}
            destructive
            busy={disconnecting}
            onConfirm={disconnect}
          >
            Disconnect
          </ConfirmButton>
        ) : (
          mode === 'idle' && (
            <Stack direction="row" wrap columnGap="s" rowGap="s">
              <Button
                ref={takeFocus('connect-key')}
                size="s"
                variant="flat"
                aria-describedby={whyConnect}
                disabled={disconnecting}
                onClick={() => {
                  // A code still being asked for is left for the key.
                  leaveCode();
                  setMode('key');
                }}
              >
                Use an API key
              </Button>
              {/* While a code is asked for, or a disconnection is on its way, it does nothing, and
                  keeps the focus a press gave it. */}
              <Button
                ref={takeFocus('connect-code')}
                size="s"
                variant="secondary"
                aria-describedby={idsOf(whyConnect, whyRefused('connect-code'))}
                disabled={asking || disconnecting}
                loading={askSpins}
                onClick={startCode}
              >
                Connect with a code
              </Button>
            </Stack>
          )
        )}
      </Stack>
      {/* Across the row, under its head: beside the buttons it was a column three words wide.
          Disconnect is the way out for a person who will not connect again (ADR 0023) — offered,
          as the ways to connect are, only while none is open or being asked for: its failure would be
          said by the key's field or the code, and its success would leave the focus on nothing. */}
      {integration.keyNotRead && (
        <Stack direction="row" wrap hAlign="space-between" vAlign="center" columnGap="m" rowGap="s">
          <Text size="s" tone="danger" className="row-words" render={<p id={notReadId} />}>
            {keyNotReadMessage(id)}
          </Text>
          {mode === 'idle' && !asking && (
            <ConfirmButton
              ref={takeFocus('disconnect')}
              shape="word"
              // The key Scia cannot read is removed from this computer: it asks once more.
              confirmLabel={DISCONNECT_NOW}
              describedBy={idsOf(whyConnect, whyRefused('disconnect'))}
              destructive
              busy={disconnecting}
              onConfirm={disconnect}
            >
              Disconnect
            </ConfirmButton>
          )}
        </Stack>
      )}
      {entering && !integration.connected && (
        <Stack rowGap="m" expandChildren render={<form ref={keyForm} onSubmit={connect} />}>
          <Textfield
            label={`${name} API key`}
            description={`Create one in your ${name} account, under API keys. Scia keeps it where this computer protects it.`}
            // By the field it is about, in the place of what describes it.
            error={refusal === null ? undefined : <span role="alert">{refusal}</span>}
            invalid={refusal !== null}
            dirty={refusal !== null}
            fullWidth
            type="password"
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value);
            }}
            // What draws the field at rest: its boundary is held to no contrast (#66).
            placeholder="Paste your API key"
            autoFocus
            autoComplete="off"
            // What is being checked is what the field says: it is not changed meanwhile.
            readOnly={busy}
            spellCheck={false}
          />
          <Stack direction="row" hAlign="end" columnGap="s">
            {/* It does nothing while the key is being checked: the check cannot be taken back,
                and a key the service accepts meanwhile is kept. */}
            <Button
              size="s"
              variant="flat"
              disabled={busy}
              onClick={() => {
                handFocusOn.current = 'connect-key';
                setMode('idle');
                setApiKey('');
                setRefusal(null);
              }}
            >
              Cancel
            </Button>
            {/* While the key is checked it does nothing, and keeps the focus a press gave it:
                a button the system disables drops the focus on the page. */}
            <Button
              type="submit"
              size="s"
              variant="primary"
              disabled={busy || apiKey.trim() === ''}
              focusableWhenDisabled={busy}
              loading={checkSpins}
            >
              Connect
            </Button>
          </Stack>
          {/* Said to who does not see the button spin. */}
          <SROnly render={<p role="status" />}>
            {busy ? `Checking the key with ${name}…` : ''}
          </SROnly>
        </Stack>
      )}
      {mode === 'code' && code !== null && !integration.connected && (
        <CodePanel
          // A new code is a new panel: what it says of its lifetime is its own.
          key={code.code}
          code={code}
          name={name}
          alert={alert}
          alertId={refusal === null ? undefined : refusalId}
          // A newer refusal — no new code given — is the one said.
          failure={
            code.failure === null || refusal !== null ? null : codeFailedMessage(code.failure, id)
          }
          asking={asking}
          canOpen={bridge() !== undefined}
          actionRef={takeFocus('code-action')}
          onOpen={() => {
            openCodePage(code);
          }}
          onAgain={startCode}
          onCancel={cancelCode}
        />
      )}
      {mode === 'idle' && alert}
      {/* Said to who does not see the page change, from a line that is always there: a live
          region, not a second status of the row, which is the account line. */}
      <SROnly render={<p aria-live="polite" />}>
        {!drawn
          ? ''
          : asking
            ? `Getting a code from ${name}…`
            : mode === 'code' && code?.status === IntegrationCodeStatus.Waiting
              ? `Enter the code ${code.code} on ${placeOf(code)}. Waiting for you to confirm it on ${name}…`
              : ''}
      </SROnly>
    </Stack>
  );
}

// Several elements that describe one control, in the order they are read.
function idsOf(...ids: readonly (string | undefined)[]): string | undefined {
  const said = ids.filter((id) => id !== undefined);
  return said.length === 0 ? undefined : said.join(' ');
}

type FocusTarget = 'disconnect' | 'connect-code' | 'connect-key' | 'code-action';

interface CodePanelProps {
  readonly code: IntegrationCode;
  readonly name: string;
  readonly alert: ReactNode;
  // Of the alert, while there is one.
  readonly alertId: string | undefined;
  // What the code said when it connected nothing.
  readonly failure: string | null;
  // A new code is being asked for.
  readonly asking: boolean;
  // Main opens the service's page; a page in a plain browser has nobody to ask.
  readonly canOpen: boolean;
  readonly actionRef: (control: { focus(): void } | null) => void;
  readonly onOpen: () => void;
  readonly onAgain: () => void;
  readonly onCancel: () => void;
}

function CodePanel({
  code,
  name,
  alert,
  alertId,
  failure,
  asking,
  canOpen,
  actionRef,
  onOpen,
  onAgain,
  onCancel,
}: CodePanelProps): ReactNode {
  const waiting = code.status === IntegrationCodeStatus.Waiting;
  const spins = useSpins(asking);
  const whereId = useId();
  const failureId = useId();
  // How long it lasts, said once and in whole minutes — one at least: a clock that ticks would be
  // read aloud at every tick, and the code was given a moment ago.
  const [lasts] = useState(
    () => Math.max(1, Math.round((Date.parse(code.expiresAt) - Date.now()) / 60_000)) * 60,
  );
  // With no main to open the page, Cancel is what the focus goes to.
  const opens = waiting && canOpen;
  return (
    <Stack rowGap="m" expandChildren>
      <Text size="s" render={<p id={whereId} />}>
        On <Text weight="semibold">{placeOf(code)}</Text>, enter this code:{' '}
        <SROnly>{code.code}</SROnly>
      </Text>
      <Text
        size="2xl"
        family="mono"
        weight="semibold"
        tracking="0.1em"
        // One press takes it whole.
        style={{ userSelect: 'all' }}
        render={<p aria-hidden="true" />}
      >
        {code.code}
      </Text>
      {failure !== null && (
        <Text size="s" tone="danger" render={<p id={failureId} role="alert" />}>
          {failure}
        </Text>
      )}
      {alert}
      {waiting && (
        <Text size="s" tone="muted" render={<p />}>
          Scia connects as soon as you confirm it. The code works for {formatDuration(lasts)}.
        </Text>
      )}
      <Stack direction="row" hAlign="end" columnGap="s">
        <Button
          ref={waiting && !canOpen ? actionRef : undefined}
          size="s"
          variant="flat"
          aria-describedby={waiting && !canOpen ? whereId : undefined}
          onClick={onCancel}
        >
          Cancel
        </Button>
        {!waiting ? (
          // While a new code is asked for it does nothing, and keeps the focus a press gave it.
          <Button
            ref={actionRef}
            size="s"
            variant="primary"
            aria-describedby={failure === null ? alertId : failureId}
            disabled={asking}
            loading={spins}
            onClick={onAgain}
          >
            Get a new code
          </Button>
        ) : (
          opens && (
            <Button
              ref={actionRef}
              size="s"
              variant="primary"
              aria-describedby={idsOf(whereId, alertId)}
              // The second click of a double click opens no second page — also when its first
              // click asked for the code, on the button this one replaced.
              onClick={(event) => {
                if (event.detail > 1) return;
                onOpen();
              }}
            >
              Open {name}
            </Button>
          )
        )}
      </Stack>
    </Stack>
  );
}
