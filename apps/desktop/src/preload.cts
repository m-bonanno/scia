// Must stay CommonJS (hence `require`): an ESM preload is silently not loaded under `sandbox: true`.
// Mirrors `SciaBridge` in apps/renderer/src/lib/bridge.ts — change both together.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');
const { BridgeChannel } =
  require('@scia/contracts/bridge') as typeof import('@scia/contracts/bridge');

function argument(name: string): string {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? '';
}

// Main says only that something changed: the listener is called with nothing.
const heardOn = (channel: string) => (listener: () => void) => {
  const heard = () => {
    listener();
  };
  ipcRenderer.on(channel, heard);
  return () => {
    ipcRenderer.off(channel, heard);
  };
};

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
    // The page names a download that has not begun; main shows the system's folder dialog for it.
    chooseFolderOf: (id: string) =>
      ipcRenderer.invoke(BridgeChannel.ChooseFolderOf, id) as Promise<unknown>,
    // The page asks and names nothing: main shows the system's folder dialog, for links not added
    // yet, and answers with an id, never a path.
    chooseFolderForLinks: () =>
      ipcRenderer.invoke(BridgeChannel.ChooseFolderForLinks) as Promise<unknown>,
    // The page says that the theme changed, not which, and once it has learned the settings after
    // reaching the engine: main asks the engine.
    themeChanged: () => ipcRenderer.invoke(BridgeChannel.ThemeChanged) as Promise<unknown>,
    // What is true of the update (`UpdateState`): main decides.
    updateOffered: () => ipcRenderer.invoke(BridgeChannel.UpdateOffered) as Promise<unknown>,
    onUpdateChanged: heardOn(BridgeChannel.UpdateChanged),
    // The page asks and names nothing: main looks for a new version now (`UpdateCheck`).
    checkForUpdates: () => ipcRenderer.invoke(BridgeChannel.CheckForUpdates) as Promise<unknown>,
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
    reportProblem: (id?: string) =>
      ipcRenderer.invoke(BridgeChannel.ReportProblem, id) as Promise<unknown>,
    // The page asks and names nothing: main gives the bytes of the next .torrent file the system
    // asked Scia to open, or the magnet, or null.
    takeOpened: () => ipcRenderer.invoke(BridgeChannel.TakeOpened) as Promise<unknown>,
    onOpened: heardOn(BridgeChannel.Opened),
    // Main says that the window was asked to close; the page takes the question, and sends the
    // person's answer, and whether to remember it (#740).
    onCloseAsked: heardOn(BridgeChannel.CloseAsked),
    takeCloseQuestion: () =>
      ipcRenderer.invoke(BridgeChannel.TakeCloseQuestion) as Promise<unknown>,
    closeWindow: (choice: string, remember: boolean) =>
      ipcRenderer.invoke(BridgeChannel.CloseWindow, choice, remember) as Promise<unknown>,
    // The page asks and names nothing: main gives the row of the notification just clicked, or null.
    takeRowAsked: () => ipcRenderer.invoke(BridgeChannel.TakeRowAsked) as Promise<unknown>,
    onRowAsked: heardOn(BridgeChannel.RowAsked),
  }),
);
