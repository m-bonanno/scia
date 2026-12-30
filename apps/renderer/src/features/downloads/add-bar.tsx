import { Button, Menu, SplitButton, Textfield } from '@viraui/react';
import { Link } from 'lucide-react';
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type SubmitEvent,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { useSpins } from '@/components/press-spins.ts';
import type { HowAdded } from '@/lib/api.ts';
import { NO_LINK_HERE, NO_MAGNET_HERE } from '@/lib/messages.ts';
import { fieldAfterAdd } from './field-after-add.ts';
import { type Pasted, pastedIn } from './pasted.ts';
import { countOf } from './selection-status.ts';

// What became of the links sent from the field. A refusal of the text itself is the field's to
// say, as `refusal`, or as `notices` when it no longer holds that text or is gone; any other failure
// the page says elsewhere. When only part of it was taken, `left` is the part that was not, for the
// field to keep in place of what was typed.
export type Added =
  | { readonly taken: true }
  | {
      readonly taken: false;
      readonly refusal: string | null;
      readonly notices: readonly string[];
      readonly left: string | null;
    };

// Another way to send what the field holds.
interface Way {
  readonly label: string;
  // Null when the person thought better of it.
  readonly how: () => HowAdded | Promise<HowAdded | null>;
  // Whether it can send what is pasted.
  readonly takes: (pasted: Pasted) => boolean;
}

interface LinksFieldProps {
  readonly onSend: (pasted: Pasted, how?: HowAdded) => Promise<Added>;
  readonly tell: (text: string) => void;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  // What it holds as it is first drawn.
  readonly initial?: string;
  readonly label: string;
  readonly placeholder: string;
  readonly buttonLabel: (pasted: Pasted) => string;
  // Whether what is pasted holds anything it sends.
  readonly takes: (pasted: Pasted) => boolean;
  // The other ways to send it, in a menu beside the button; with none, the button is alone.
  readonly more?: { readonly label: string; readonly ways: readonly Way[] };
}

interface AddBarProps {
  readonly onAdd: (pasted: Pasted, how?: HowAdded) => Promise<Added>;
  readonly tell: (text: string) => void;
  // Asks for a folder and answers with its id, or null; undefined where the system has no dialog.
  readonly chooseFolder: (() => Promise<string | null>) | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  // Whether a service is connected, which a magnet needs: the placeholder names magnets only then.
  readonly takesMagnets: boolean;
}

// How many it sends, when more than one: files, or — with a magnet among them — links.
function buttonLabel({ links, magnets }: Pasted): string {
  const count = links.length + magnets.length;
  if (count <= 1) return 'Download';
  return `Download ${countOf(count, magnets.length === 0 ? 'file' : 'link')}`;
}

export function AddBar({
  onAdd,
  tell,
  chooseFolder,
  inputRef,
  takesMagnets,
}: AddBarProps): ReactNode {
  const ways: Way[] = [
    {
      label: 'Add without starting',
      how: () => ({ start: false }),
      // A magnet goes to the service at once: it has no state in which it waits for a start.
      takes: ({ magnets }) => magnets.length === 0,
    },
  ];
  if (chooseFolder !== undefined) {
    ways.unshift({
      label: 'Choose a folder…',
      how: async () => {
        const folder = await chooseFolder();
        return folder === null ? null : { folder };
      },
      takes: () => true,
    });
  }
  return (
    <LinksField
      onSend={onAdd}
      tell={tell}
      inputRef={inputRef}
      label="Links to download"
      placeholder={takesMagnets ? 'Paste links or magnets' : 'Paste one or more links'}
      buttonLabel={buttonLabel}
      takes={({ links, magnets }) => links.length + magnets.length > 0}
      more={{ label: 'More ways to download', ways }}
    />
  );
}

// A field of one or more links and the button that sends them, which keeps what was not taken.
export function LinksField({
  onSend,
  tell,
  inputRef,
  initial = '',
  label,
  placeholder,
  buttonLabel,
  takes,
  more,
}: LinksFieldProps): ReactNode {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  // While how to send it is still being chosen, as in the system's dialog.
  const [choosing, setChoosing] = useState(false);
  // One press at a time, whatever was drawn at the next.
  const sending = useRef(false);
  const spins = useSpins(busy);
  const [refusal, setRefusal] = useState<string | null>(null);
  // What the field holds now: an answer about text it no longer holds is not said under it.
  const holds = useRef(text);
  const chosen = useRef(false);
  const pasted = pastedIn(text);
  const nothing = !takes(pasted);

  const edit = (value: string) => {
    holds.current = value;
    setText(value);
    setRefusal(null);
  };

  const send = async (how?: HowAdded) => {
    // What the field holds now: it can be edited while a folder is chosen.
    const sent = holds.current;
    const given = pastedIn(sent);
    if (!takes(given)) return;
    setBusy(true);
    const added = await onSend(given, how);
    // What was typed after the text sent, while its links were on their way, is kept after
    // what the engine left of it, and a failed add never clears what was typed.
    const now = holds.current;
    const field = fieldAfterAdd(sent, now, added.taken ? '' : (added.left ?? sent));
    if (field !== null) edit(field);
    if (added.taken) return;
    if (now === sent && inputRef.current !== null) setRefusal(added.refusal);
    else for (const notice of added.notices) tell(notice);
  };
  const once = (work: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    void work().finally(() => {
      sending.current = false;
      setChoosing(false);
      setBusy(false);
    });
  };
  const sendBy = async (how: Way['how']) => {
    setChoosing(true);
    const way = await how();
    if (way !== null) await send(way);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    once(() => send());
  };

  const off = nothing || busy || choosing;
  const button = {
    type: 'submit',
    loading: spins,
    // One Tab from the empty field goes to the filters.
    focusableWhenDisabled: false,
    // It is disabled by its own press: one of the keyboard leaves the focus in the field.
    onKeyDown: swallowHeldEnter,
    onClick: (event: MouseEvent) => {
      if (event.detail === 0) inputRef.current?.focus();
    },
    children: buttonLabel(pasted),
  } as const;

  return (
    <form onSubmit={submit}>
      <Textfield
        ref={inputRef}
        fullWidth
        value={text}
        onChange={(event) => {
          edit(event.target.value);
        }}
        // With no link in it the button is off, and the form does not hear Enter.
        onKeyDown={({ key, nativeEvent }) => {
          if (key !== 'Enter' || nativeEvent.isComposing) return;
          if (nothing && text.trim() !== '')
            setRefusal(/magnet:/i.test(text) ? NO_MAGNET_HERE : NO_LINK_HERE);
        }}
        aria-label={label}
        placeholder={placeholder}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        startAddon={<Link size={16} aria-hidden="true" />}
        endAddon={
          more === undefined ? (
            <Button size="s" variant="primary" disabled={off} {...button} />
          ) : (
            <SplitButton size="s" disabled={off}>
              <SplitButton.Action {...button} />
              <Menu
                onOpenChange={(_, { reason }) => {
                  chosen.current = reason === 'item-press';
                }}
                // A choice empties the field and turns the opener off, which would lose the focus.
                onOpenChangeComplete={(open) => {
                  if (!open && chosen.current) inputRef.current?.focus();
                }}
              >
                <SplitButton.Trigger
                  aria-label={more.label}
                  focusableWhenDisabled={false}
                  // Held on, it would choose the first way as the menu opens.
                  onKeyDown={swallowHeldEnter}
                />
                <Menu.Popup align="end" side="bottom">
                  {more.ways.map(({ label: name, how, takes: can }) => (
                    <Menu.Item
                      key={name}
                      disabled={!can(pasted)}
                      onKeyDown={swallowHeldEnter}
                      onClick={() => {
                        once(() => sendBy(how));
                      }}
                    >
                      {name}
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu>
            </SplitButton>
          )
        }
        invalid={refusal !== null}
        dirty={refusal !== null}
        error={<span role="alert">{refusal}</span>}
      />
    </form>
  );
}
