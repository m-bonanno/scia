import { Separator, Stack, Surface, Text, Title } from '@viraui/react';
import { Children, Fragment, isValidElement, type ReactNode, useId } from 'react';

interface SettingsSectionProps {
  readonly title: string;
  // What its rows have in common, in a sentence or two.
  readonly about?: string;
  readonly children: ReactNode;
}

// A section of Settings (#206): its heading, and under it the card that holds its rows, a line
// between one and the next.
export function SettingsSection({ title, about, children }: SettingsSectionProps): ReactNode {
  const titleId = useId();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <Stack rowGap="m" expandChildren render={<section aria-labelledby={titleId} />}>
      <Stack rowGap="s">
        <Title size="6" render={<h3 id={titleId} />}>
          {title}
        </Title>
        {about !== undefined && (
          <Text size="s" tone="muted" render={<p />}>
            {about}
          </Text>
        )}
      </Stack>
      <Surface
        color={2}
        radius="m"
        hPadding="m"
        vPadding="m"
        render={<Stack rowGap="m" enableContainer />}
      >
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            {index > 0 && <Separator />}
            {row}
          </Fragment>
        ))}
      </Surface>
    </Stack>
  );
}
