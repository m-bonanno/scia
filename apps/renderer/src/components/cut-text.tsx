import { Text, type TextProps } from '@viraui/react';
import type { ReactNode } from 'react';

interface CutTextProps extends Omit<TextProps, 'className' | 'render' | 'trim' | 'whiteSpace'> {
  // What its tooltip says, where the text holds words for a screen reader alone too.
  readonly whole?: string | undefined;
}

// A text on one line, cut where its room ends; its tooltip says the whole of it when it is cut.
// Not ViraUI's `ClampText`: Chromium leaves out letters before the cut of a name written right to
// left (#560).
export function CutText({ whole, ...text }: CutTextProps): ReactNode {
  return (
    <Text
      className="cut-text"
      data-tip=""
      data-whole={whole}
      size="s"
      trim={false}
      whiteSpace="nowrap"
      {...text}
    />
  );
}
