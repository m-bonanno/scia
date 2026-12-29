import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { type Added, LinksField } from '@/features/downloads/add-bar.tsx';
import type { Pasted } from '@/features/downloads/pasted.ts';
import { countOf } from '@/features/downloads/selection-status.ts';
import { LINK_CUT_AT_SPACE, SERVICE_NAME } from '@/lib/messages.ts';

interface SaveLinksProps {
  readonly onSave: (pasted: Pasted) => Promise<Added>;
  // Says what was not saved once this field, which would say it, is gone.
  readonly tell: (text: string) => void;
  // The button that opened it, which takes the focus back.
  readonly opener: RefObject<HTMLElement | null>;
  // Everything was saved, or Escape.
  readonly onClose: () => void;
}

// The field of the links to save on the account, open while the person asks for it (#595). It closes
// alone at Escape, which on the page around it leaves the page.
export function SaveLinks({ onSave, tell, opener, onClose }: SaveLinksProps): ReactNode {
  const room = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  // The person may have gone on to something else while the links were on their way.
  const close = () => {
    const at = document.activeElement;
    if (at === document.body || room.current?.contains(at)) opener.current?.focus();
    onClose();
  };
  return (
    <div
      ref={room}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        close();
      }}
    >
      <LinksField
        onSend={async (pasted) => {
          const sent = input.current?.value;
          const saved = await onSave(pasted);
          const field = input.current;
          if (!saved.taken) {
            if (field === null && saved.refusal !== null) tell(saved.refusal);
          } else {
            if (pasted.cut) tell(LINK_CUT_AT_SPACE);
            if (field?.value === sent) close();
          }
          return saved;
        }}
        inputRef={input}
        label={`Links to save on ${SERVICE_NAME.alldebrid}`}
        placeholder="Paste links to save, not to download"
        buttonLabel={({ links }) =>
          links.length <= 1 ? 'Save' : `Save ${countOf(links.length, 'link')}`
        }
        // A magnet is answered too: with why it is not saved.
        takes={({ links, magnets }) => links.length + magnets.length > 0}
      />
    </div>
  );
}
