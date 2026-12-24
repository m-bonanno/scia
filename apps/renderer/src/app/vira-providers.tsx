import { Dialog, Tooltip } from '@viraui/react';
import type { ReactNode } from 'react';
import { Tips } from '@/components/tips.tsx';

// What ViraUI's windows and tooltips ask for, once, around the page.
export function ViraProviders({ children }: { readonly children: ReactNode }) {
  return (
    <Dialog.Provider>
      <Dialog.IndentBackground />
      {/* ViraUI keeps `will-change: transform` here at rest, which takes the page's text its
          subpixel rendering; `position` then keeps the page above the empty background, which
          would take every click. */}
      <Dialog.Indent style={{ position: 'relative', willChange: 'auto' }}>
        <Tooltip.Provider>{children}</Tooltip.Provider>
      </Dialog.Indent>
      <Tips />
    </Dialog.Provider>
  );
}
