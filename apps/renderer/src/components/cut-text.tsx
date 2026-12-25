import { ClampText, Text, type TextProps } from '@viraui/react';
import type { ReactNode } from 'react';

interface CutTextProps extends Omit<TextProps, 'children' | 'render' | 'size' | 'trim'> {
  // What its tooltip says, where the text holds words for a screen reader alone too.
  readonly whole?: string | undefined;
  readonly children: ReactNode;
}

// A text on one line, cut where its room ends; its tooltip says the whole of it when it is cut.
export function CutText({ whole, children, ...text }: CutTextProps): ReactNode {
  return (
    <ClampText
      className="cut-text"
      data-tip=""
      data-whole={whole}
      render={<Text size="s" trim={false} {...text} />}
    >
      {children}
    </ClampText>
  );
}
