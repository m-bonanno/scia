// First, before any module that builds a schema: zod is configured for the page's policy.
import './lib/zod-jitless.ts';
// ViraUI's theme, the letters and ViraUI's reset, then Scia's own sheets, which read them.
import '@viraui/foundation/vira.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/oxanium';
import '@viraui/react/preflight.css';
import './styles.css';
import './not-yet-vira.css';
import './vira-theme.css';
import './vira-corallo.css';
import './vira-overrides.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app.tsx';
import { ViraProviders } from './app/vira-providers.tsx';
import { startLive } from './lib/live.ts';

const root = document.getElementById('root');
if (root === null) {
  throw new Error('index.html is missing #root');
}

startLive();

createRoot(root).render(
  <StrictMode>
    <ViraProviders>
      <App />
    </ViraProviders>
  </StrictMode>,
);
