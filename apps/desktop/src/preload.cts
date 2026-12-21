// Must stay CommonJS (hence `require`): an ESM preload is silently not loaded under `sandbox: true`.
// Mirrors `SciaBridge` in apps/renderer/src/lib/bridge.ts — change both together.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');
const { BridgeChannel } =
  require('@scia/contracts/bridge') as typeof import('@scia/contracts/bridge');

function argument(name: string): string {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? '';
}

contextBridge.exposeInMainWorld(
  'scia',
  Object.freeze({
    apiToken: argument('scia-api-token'),
    version: argument('scia-version'),
    platform: process.platform,
    // The page names a download; main asks the engine where its file is.
    revealDownload: (id: string) =>
      ipcRenderer.invoke(BridgeChannel.RevealDownload, id) as Promise<unknown>,
    openDownload: (id: string) =>
      ipcRenderer.invoke(BridgeChannel.OpenDownload, id) as Promise<unknown>,
    // The page names a group; main asks the engine where its folder is.
    openGroupFolder: (id: string) =>
      ipcRenderer.invoke(BridgeChannel.OpenGroupFolder, id) as Promise<unknown>,
    // The page asks and names nothing: main shows the system's folder dialog.
    chooseDownloadFolder: () =>
      ipcRenderer.invoke(BridgeChannel.ChooseDownloadFolder) as Promise<unknown>,
    // The page says that the theme changed, not which, and once it has learned the settings after
    // reaching the engine: main asks the engine.
    themeChanged: () => ipcRenderer.invoke(BridgeChannel.ThemeChanged) as Promise<unknown>,
    // The version of an update a quit would install and the one a quit before could not install,
    // each or null (`UpdateState`); main decides.
    updateOffered: () => ipcRenderer.invoke(BridgeChannel.UpdateOffered) as Promise<unknown>,
    // Main says only that what it offers changed; the listener is called with nothing.
    onUpdateChanged: (listener: () => void) => {
      const heard = () => {
        listener();
      };
      ipcRenderer.on(BridgeChannel.UpdateChanged, heard);
      return () => {
        ipcRenderer.off(BridgeChannel.UpdateChanged, heard);
      };
    },
    restartToUpdate: () => ipcRenderer.invoke(BridgeChannel.RestartToUpdate) as Promise<unknown>,
    // The page asks and names nothing: main shows the downloaded update in the file manager.
    showUpdateFile: () => ipcRenderer.invoke(BridgeChannel.UpdateShowFile) as Promise<unknown>,
    // The page names a service; main asks the engine for its code's page, and opens it.
    openCodePage: (id: string) =>
      ipcRenderer.invoke(BridgeChannel.OpenCodePage, id) as Promise<unknown>,
    // The page names downloads by id; main asks the engine for their files and moves them to the
    // system's trash (`TrashAnswer`).
    trashDownloads: (ids: readonly string[]) =>
      ipcRenderer.invoke(BridgeChannel.TrashDownloads, ids) as Promise<unknown>,
    // The page asks and names nothing: main opens Scia's support page.
    openSupportPage: () => ipcRenderer.invoke(BridgeChannel.OpenSupportPage) as Promise<unknown>,
  }),
);
