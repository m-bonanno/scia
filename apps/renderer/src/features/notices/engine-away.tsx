import { Spinner, Stack, Surface, Text } from '@viraui/react';
import type { ReactNode } from 'react';
import { ENGINE_UNREACHABLE } from '@/lib/messages.ts';

// Said for as long as it is true, where the person looks: no notice, which goes by itself, and not
// in the colour of a failure, or it would read as what the field above refused.
export function EngineAway({ heard = true }: { readonly heard?: boolean }): ReactNode {
  return (
    <Surface
      color={2}
      radius="m"
      hPadding="m"
      vPadding="m"
      render={<Stack direction="row" vAlign="center" columnGap="s" />}
    >
      <Spinner size="s" aria-hidden="true" />
      <Text size="s" render={<p role={heard ? 'alert' : undefined} />}>
        {ENGINE_UNREACHABLE}
      </Text>
    </Surface>
  );
}
