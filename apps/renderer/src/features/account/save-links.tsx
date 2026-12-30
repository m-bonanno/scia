import { SERVICE_NAME } from '@scia/contracts';
import { Button, Popover, Stack } from '@viraui/react';
import { type ReactNode, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { type Added, LinksField } from '@/features/downloads/add-bar.tsx';
import { fieldAfterAdd } from '@/features/downloads/field-after-add.ts';
import type { Pasted } from '@/features/downloads/pasted.ts';
import { countOf } from '@/features/downloads/selection-status.ts';
import { LINK_CUT_AT_SPACE } from '@/lib/messages.ts';

type OnSave = (pasted: Pasted) => Promise<Added>;

interface SaveLinksProps {
  readonly onSave: OnSave;
  // Says what was not saved once this field, which would say it, is gone or holds something else.
  readonly tell: (text: string) => void;
  // What the field holds when it opens again: what it held as a press beside it, or the focus, left
  // it, and what was not saved once it had closed. The page keeps it, as this button comes and goes.
  readonly draft: string;
  readonly onDraft: (change: (before: string) => string) => void;
}

// One opening of the field, and the text it has on its way.
interface Opening {
  sent: string | null;
}

// The button that opens the field of the links to save on the account, and the field (#595, #888).
export function SaveLinks({ onSave, tell, draft, onDraft }: SaveLinksProps): ReactNode {
  const [open, setOpen] = useState(false);
  // The text the field last opened with, and which opening that was.
  const [last, setLast] = useState({ initial: '', nth: 0 });
  const field = useRef<HTMLDivElement>(null);
  const opening = useRef<Opening | null>(null);
  const keep = (left: string) => {
    if (left !== '') onDraft((before) => (before === '' ? left : `${before} ${left}`));
  };
  const close = (left: string) => {
    opening.current = null;
    keep(left);
    setOpen(false);
  };
  // What is on its way is not offered twice: what of it is not saved comes back by itself.
  const heldBesideTheSent = () => {
    const now = field.current?.querySelector('input')?.value ?? '';
    const sent = opening.current?.sent ?? null;
    return sent === null ? now : (fieldAfterAdd(sent, now, '') ?? now);
  };
  // A press on a row selects it, and the selection's bar takes the place of this button before the
  // press is a click, which is when the popover would say that it closes.
  const onGone = useEffectEvent(() => {
    if (opening.current === null) return;
    keep(heldBesideTheSent());
    opening.current = null;
  });
  useLayoutEffect(
    () => () => {
      onGone();
    },
    [],
  );
  return (
    <Popover
      open={open}
      onOpenChange={(opens, { reason }) => {
        if (opens) {
          opening.current = { sent: null };
          setLast({ initial: draft, nth: last.nth + 1 });
          onDraft(() => '');
          setOpen(true);
          return;
        }
        const leftOpen = reason === 'outside-press' || reason === 'focus-out';
        close(leftOpen ? heldBesideTheSent() : '');
      }}
    >
      <Popover.Trigger
        render={<Button size="s" variant="secondary" />}
        // Held on, it would save what the field opens with.
        onKeyDown={swallowHeldEnter}
      >
        Save links
      </Popover.Trigger>
      <Popover.Sheet
        title="Save links"
        description={`They are kept on ${SERVICE_NAME.alldebrid}, and not downloaded.`}
        align="end"
      >
        <Stack ref={field} expandChildren>
          <Field
            key={last.nth}
            initial={last.initial}
            onSave={async (pasted, sent) => {
              const from = opening.current;
              if (from === null) return onSave(pasted);
              from.sent = sent;
              const saved = await onSave(pasted);
              from.sent = null;
              if (!saved.taken && opening.current !== from) keep(saved.left ?? sent);
              return saved;
            }}
            tell={tell}
            onSaved={() => {
              close('');
            }}
          />
        </Stack>
      </Popover.Sheet>
    </Popover>
  );
}

interface FieldProps {
  readonly initial: string;
  readonly onSave: (pasted: Pasted, sent: string) => Promise<Added>;
  readonly tell: (text: string) => void;
  // Everything it held was saved.
  readonly onSaved: () => void;
}

// One for each time the popover opens: an answer that comes late finds the field it was asked from,
// or none.
function Field({ initial, onSave, tell, onSaved }: FieldProps): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <LinksField
      initial={initial}
      onSend={async (pasted) => {
        const sent = input.current?.value ?? '';
        const saved = await onSave(pasted, sent);
        if (saved.taken) {
          if (pasted.cut) tell(LINK_CUT_AT_SPACE);
          if (input.current?.value === sent) onSaved();
        }
        return saved;
      }}
      tell={tell}
      inputRef={input}
      label={`Links to save on ${SERVICE_NAME.alldebrid}`}
      placeholder="Paste one or more links"
      buttonLabel={({ links }) =>
        links.length <= 1 ? 'Save' : `Save ${countOf(links.length, 'link')}`
      }
      // A magnet is answered too: with why it is not saved.
      takes={({ links, magnets }) => links.length + magnets.length > 0}
    />
  );
}
