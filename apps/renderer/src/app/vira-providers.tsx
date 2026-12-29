import { Dialog, Tooltip } from '@viraui/react';
import type { ReactNode } from 'react';
import { Tips } from '@/components/tips.tsx';

// What ViraUI's windows and tooltips ask for, once, around the page.
export function ViraProviders({ children }: { readonly children: ReactNode }) {
  return (
    <Dialog.Provider>
      {/* Not `Dialog.Indent`, which moves the page as a sheet opens: at rest too it takes the page's
          text its subpixel rendering. */}
      <Tooltip.Provider>{children}</Tooltip.Provider>
      <Tips />
    </Dialog.Provider>
  );
}
