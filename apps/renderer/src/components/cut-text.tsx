import { ClampText, Text } from '@viraui/react';
import type { ReactNode } from 'react';

// A name on one line, cut where its room ends; its tooltip says the whole of it when it is cut.
export function CutText({ children }: { readonly children: string }): ReactNode {
  return (
    <ClampText className="cut-text" data-tip="" render={<Text size="s" trim={false} />}>
      {children}
    </ClampText>
  );
}
