import type { ReactNode } from 'react';
import { bridge } from '@/lib/bridge.ts';
import { SUPPORT_PAGE_NOT_OPENED } from '@/lib/messages.ts';
import { PageButton } from './page-button.tsx';

// A quiet way to support Scia (#271): main opens the page in the person's browser, and Scia itself
// sends nothing.
export function SupportScia(): ReactNode {
  const shell = bridge();
  // A page in a plain browser has no main to open the page.
  if (shell === undefined) return null;
  return (
    <PageButton
      label="Support Scia"
      open={() => shell.openSupportPage()}
      notOpened={SUPPORT_PAGE_NOT_OPENED}
    />
  );
}
