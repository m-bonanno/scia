import type { Integration, IntegrationCode, IntegrationId, KeptSite } from '@scia/contracts';
import { useState } from 'react';

// What of the services and of the sites outlives a visit to Settings, whose sheet is taken off the page.
export function useKeptServices() {
  // A visit draws the last list at once, and keeps it while the engine does not answer.
  const [integrations, setIntegrations] = useState<Integration[] | null>(null);
  const [sites, setSites] = useState<readonly KeptSite[]>([]);
  // The code each row left on screen, waiting, when Settings last closed: the engine waits for it
  // as long as it works (#146), and the row draws it again at the next visit.
  const [left, setLeft] = useState<ReadonlyMap<IntegrationId, IntegrationCode>>(new Map());
  return { integrations, setIntegrations, sites, setSites, left, setLeft };
}

export type KeptServices = ReturnType<typeof useKeptServices>;
