import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { noticesOf } from '../desktop/scripts/bundled-notices.ts';
import { DEV_API_PORT, DEV_API_TOKEN } from '../server/src/dev-token.ts';

const devApi = process.env.SCIA_DEV_API ?? `http://127.0.0.1:${String(DEV_API_PORT)}`;

// The licences of what the page is made of, beside it.
const notices: Plugin = {
  name: 'third-party-notices',
  apply: 'build',
  generateBundle(_options, bundle) {
    const files = Object.values(bundle).flatMap((output) =>
      output.type === 'chunk'
        ? Object.entries(output.modules).flatMap(([file, { renderedLength }]) =>
            renderedLength > 0 ? [file] : [],
          )
        : [],
    );
    this.emitFile({ type: 'asset', fileName: 'third-party.txt', source: noticesOf(files) });
  },
};

export default defineConfig({
  plugins: [react(), notices],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    strictPort: true,
    // The proxy adds the dev token, so a plain browser tab works without the preload. The engine
    // answers only its own host name, so the proxy presents itself as the engine's origin.
    proxy: {
      '/api': {
        target: devApi,
        changeOrigin: true,
        headers: { authorization: `Bearer ${DEV_API_TOKEN}` },
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
