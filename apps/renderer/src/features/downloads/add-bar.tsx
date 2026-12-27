import { Button, Textfield } from '@viraui/react';
import { Link } from 'lucide-react';
import { type ReactNode, type RefObject, type SubmitEvent, useRef, useState } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { useSpins } from '@/components/press-spins.ts';
import { fieldAfterAdd } from './field-after-add.ts';
import { type Pasted, pastedIn } from './pasted.ts';
import { countOf } from './selection-status.ts';

// What became of the links sent from the field. A refusal of the text itself is the field's to
// say; any other failure the page says elsewhere. When only part of it was taken, `left` is the
// part that was not, for the field to keep in place of what was typed.
export type Added =
  | { readonly taken: true }
  | { readonly taken: false; readonly refusal: string | null; readonly left: string | null };

interface LinksFieldProps {
  readonly onSend: (pasted: Pasted) => Promise<Added>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly placeholder: string;
  readonly buttonLabel: (pasted: Pasted) => string;
  // Whether what is pasted holds anything it sends.
  readonly takes: (pasted: Pasted) => boolean;
}

interface AddBarProps {
  readonly onAdd: (pasted: Pasted) => Promise<Added>;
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

export function AddBar({ onAdd, inputRef, takesMagnets }: AddBarProps): ReactNode {
  return (
    <LinksField
      onSend={onAdd}
      inputRef={inputRef}
      label="Links to download"
      placeholder={takesMagnets ? 'Paste links or magnets' : 'Paste one or more links'}
      buttonLabel={buttonLabel}
      takes={({ links, magnets }) => links.length + magnets.length > 0}
    />
  );
}

// A field of one or more links and the button that sends them, which keeps what was not taken.
export function LinksField({
  onSend,
  inputRef,
  label,
  placeholder,
  buttonLabel,
  takes,
}: LinksFieldProps): ReactNode {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const spins = useSpins(busy);
  const [refusal, setRefusal] = useState<string | null>(null);
  // What the field holds now: an answer about text it no longer holds is not said under it.
  const holds = useRef('');
  const pasted = pastedIn(text);
  const nothing = !takes(pasted);

  const edit = (value: string) => {
    holds.current = value;
    setText(value);
    setRefusal(null);
  };

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (nothing || busy) return;
    setBusy(true);
    const sent = text;
    void onSend(pasted)
      .then((added) => {
        // What was typed after the text sent, while its links were on their way, is kept after
        // what the engine left of it, and a failed add never clears what was typed.
        const now = holds.current;
        const field = fieldAfterAdd(sent, now, added.taken ? '' : (added.left ?? sent));
        if (field !== null) edit(field);
        if (!added.taken && now === sent) setRefusal(added.refusal);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form onSubmit={submit}>
      <Textfield
        ref={inputRef}
        className="add-field"
        fullWidth
        value={text}
        onChange={(event) => {
          edit(event.target.value);
        }}
        aria-label={label}
        placeholder={placeholder}
        autoFocus
        spellCheck={false}
        autoComplete="off"
        startAddon={<Link size={16} aria-hidden="true" />}
        endAddon={
          <Button
            type="submit"
            variant="primary"
            className="primary-fill"
            disabled={nothing || busy}
            loading={spins}
            // One Tab from the empty field goes to the filters.
            focusableWhenDisabled={false}
            // It is disabled by its own press: one of the keyboard leaves the focus in the field.
            onKeyDown={swallowHeldEnter}
            onClick={(event) => {
              if (event.detail === 0) inputRef.current?.focus();
            }}
          >
            {buttonLabel(pasted)}
          </Button>
        }
        invalid={refusal !== null}
        dirty={refusal !== null}
        error={<span role="alert">{refusal}</span>}
      />
    </form>
  );
}
