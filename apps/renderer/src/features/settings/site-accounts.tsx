import { type KeptSite, SITE_NAME } from '@scia/contracts';
import { Separator, Stack, Text } from '@viraui/react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ConfirmButton } from '@/components/confirm-button.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/messages.ts';
import { SettingRow } from './setting-row.tsx';
import { SettingsSection } from './settings-section.tsx';
import type { KeptServices } from './use-kept-services.ts';

interface SiteAccountsSectionProps {
  readonly services: KeptServices;
  readonly onError: (error: unknown) => void;
  // A site forgotten leaves the page, and the section with the last: the focus on it goes here.
  readonly takeFocus: () => void;
}

// The sites whose session the browser extension handed to Scia (docs/adr/0034). With none, nothing
// is drawn: only the extension adds one.
export function SiteAccountsSection({
  services: { sites, setSites },
  onError,
  takeFocus,
}: SiteAccountsSectionProps): ReactNode {
  useEffect(() => {
    let current = true;
    api
      .siteSessions()
      .then((held) => {
        if (current) setSites(held);
      })
      .catch(onError);
    return () => {
      current = false;
    };
  }, [setSites, onError]);

  if (sites.length === 0) return null;
  return (
    <SettingsSection
      title="Your accounts"
      about="Through the browser extension, Scia can use your account on these sites. Forgetting one here does not sign you out in the browser."
    >
      <Stack rowGap="m" hPadding={[0, 0]} expandChildren render={<ul />}>
        {sites.map((kept, index) => (
          <Stack key={kept.site} rowGap="m" render={<li />}>
            {index > 0 && <Separator />}
            <SiteRow
              kept={kept}
              onForgotten={(focused) => {
                if (focused) takeFocus();
                setSites((before) => before.filter((other) => other.site !== kept.site));
              }}
            />
          </Stack>
        ))}
      </Stack>
    </SettingsSection>
  );
}

interface SiteRowProps {
  readonly kept: KeptSite;
  readonly onForgotten: (focused: boolean) => void;
}

function SiteRow({ kept: { site, notRead }, onForgotten }: SiteRowProps): ReactNode {
  const nameId = useId();
  const troubleId = useId();
  const row = useRef<HTMLDivElement>(null);
  const [forgetting, setForgetting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const forget = () => {
    setRefusal(null);
    setForgetting(true);
    api
      .forgetSiteSession(site)
      .then(() => {
        onForgotten(row.current?.contains(document.activeElement) ?? false);
      })
      .catch((error: unknown) => {
        setRefusal(errorMessage(error));
        setForgetting(false);
      });
  };

  const trouble =
    refusal ??
    (notRead
      ? 'Scia could not read back the session it kept. Hand it over again from the extension.'
      : null);

  return (
    <SettingRow
      render={<div ref={row} />}
      label={<span id={nameId}>{SITE_NAME[site]}</span>}
      below={
        trouble !== null && (
          <Text
            size="s"
            tone="danger"
            render={<p id={troubleId} {...(refusal !== null && { role: 'alert' })} />}
          >
            {trouble}
          </Text>
        )
      }
    >
      <ConfirmButton
        shape="word"
        // The session is removed from this computer: it asks once more.
        confirmLabel="Forget now"
        destructive
        busy={forgetting}
        of={nameId}
        describedBy={trouble === null ? undefined : troubleId}
        onConfirm={forget}
      >
        Forget
      </ConfirmButton>
    </SettingRow>
  );
}
