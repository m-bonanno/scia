import { SERVICE_NAME } from '@scia/contracts';
import { Button, Popover, Stack } from '@viraui/react';
import { type ReactNode, useRef, useState } from 'react';
import { type Added, LinksField } from '@/features/downloads/add-bar.tsx';
import type { Pasted } from '@/features/downloads/pasted.ts';
import { countOf } from '@/features/downloads/selection-status.ts';
import { LINK_CUT_AT_SPACE } from '@/lib/messages.ts';

type OnSave = (pasted: Pasted) => Promise<Added>;

interface SaveLinksProps {
  readonly onSave: OnSave;
  // Says what was not saved once this field, which would say it, is gone or holds something else.
  readonly tell: (text: string) => void;
  // What the field held as a press beside it, or the focus, left it: it holds it when it opens again.
  readonly draft: string;
  readonly onDraft: (text: string) => void;
}

// The button that opens the field of the links to save on the account, and the field (#595, #888).
export function SaveLinks({ onSave, tell, draft, onDraft }: SaveLinksProps): ReactNode {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const onItsWay = useRef<string | undefined>(undefined);
  const close = (left: string) => {
    onDraft(left);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(opens, { reason }) => {
        if (opens) {
          setOpen(true);
          return;
        }
        const text = field.current?.querySelector('input')?.value ?? '';
        const leftOpen = reason === 'outside-press' || reason === 'focus-out';
        // What is on its way is not offered twice: what of it is not saved is told.
        close(leftOpen && text !== onItsWay.current ? text : '');
      }}
    >
      <Popover.Trigger render={<Button size="s" variant="secondary" />}>Save links</Popover.Trigger>
      <Popover.Sheet
        title="Save links"
        description={`They are kept on ${SERVICE_NAME.alldebrid}, and not downloaded.`}
        align="end"
      >
        <Stack ref={field} expandChildren>
          <Field
            initial={draft}
            onSave={(pasted, sent) => {
              onItsWay.current = sent;
              return onSave(pasted).finally(() => {
                onItsWay.current = undefined;
              });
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
  readonly onSave: (pasted: Pasted, sent: string | undefined) => Promise<Added>;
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
        const sent = input.current?.value;
        const saved = await onSave(pasted, sent);
        if (saved.taken) {
          if (pasted.cut) tell(LINK_CUT_AT_SPACE);
          if (input.current !== null && input.current.value === sent) onSaved();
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
