import { ClampText, Text, type TextProps } from '@viraui/react';
import type { ReactNode } from 'react';

interface CutTextProps extends Omit<TextProps, 'render' | 'trim' | 'whiteSpace'> {
  // What its tooltip says, where the text holds words for a screen reader alone too.
  readonly whole?: string | undefined;
}

// A text on one line, cut where its room ends; its tooltip says the whole of it when it is cut. Its
// letters are not trimmed to: what hides the end of the line would hide their top too (#771).
export function CutText({ whole, className, children, ...text }: CutTextProps): ReactNode {
  return (
    <ClampText
      className={className}
      render={<Text size="s" trim={false} data-tip="" data-whole={whole} {...text} />}
    >
      {children}
    </ClampText>
  );
}
