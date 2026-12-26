import { Stack, Surface, Text } from '@viraui/react';
import { type ReactNode, useId } from 'react';

interface SettingsSectionProps {
  readonly title: string;
  readonly children: ReactNode;
}

// A section of Settings (#206): its heading, and under it the card that holds its rows.
export function SettingsSection({ title, children }: SettingsSectionProps): ReactNode {
  const titleId = useId();
  return (
    <Stack rowGap="s" expandChildren render={<section aria-labelledby={titleId} />}>
      <Text size="s" weight="semibold" tone="muted" hPadding="m" render={<h3 id={titleId} />}>
        {title}
      </Text>
      <Surface
        color={1}
        radius="m"
        hPadding="m"
        vPadding="m"
        render={<Stack rowGap="m" enableContainer />}
      >
        {children}
      </Surface>
    </Stack>
  );
}
