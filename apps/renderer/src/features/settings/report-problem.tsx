import type { ReactNode } from 'react';
import { askToReport, bridge } from '@/lib/bridge.ts';
import { REPORT_PAGE_NOT_OPENED } from '@/lib/messages.ts';
import { PageButton } from './page-button.tsx';

// Main copies a report and opens GitHub's form for it (docs/adr/0036): the person sends it.
export function ReportProblem(): ReactNode {
  const shell = bridge();
  if (shell === undefined) return null;
  return (
    <PageButton
      label="Report a problem"
      open={() => askToReport(shell)}
      notOpened={REPORT_PAGE_NOT_OPENED}
    />
  );
}
