import { type CloseChoice, ProblemReport } from '@scia/contracts/bridge';

// What the desktop shell gives the page beyond HTTP. Fields are required so a half-wired bridge
// does not compile. `window.scia` is absent in a plain browser during development, where the
// Vite proxy adds the dev token instead.
export interface SciaBridge {
  readonly apiToken: string;
  readonly version: string;
  readonly platform: string;
  // Main asks the engine where the file is: the page never sends a path.
  revealDownload(id: string): Promise<unknown>;
  openDownload(id: string): Promise<unknown>;
  // Main asks the engine where the group's folder is: the page names the group.
  openGroupFolder(id: string): Promise<unknown>;
  // Main shows the system's folder dialog and tells the engine: the page sends no path.
  chooseDownloadFolder(): Promise<unknown>;
  // The same for one download that has not begun, which the page names by its id (#39).
  chooseFolderOf(id: string): Promise<unknown>;
  // A folder for links not added yet (#757): main answers with the id the engine gave it
  // (`FolderForLinks`, @scia/contracts/bridge), which is sent with them.
  chooseFolderForLinks(): Promise<unknown>;
  // The window's own colours are main's: the page says that the theme changed, and once it has
  // learned the settings after reaching the engine, and main asks the engine which it is.
  themeChanged(): Promise<unknown>;
  // Whether this Scia updates itself, the version of an update the next quit would install, the one
  // a quit before could not install and the one on its way (`UpdateState`, @scia/contracts/bridge):
  // main decides, and says when that changed — with nothing more, so the page asks again.
  updateOffered(): Promise<unknown>;
  onUpdateChanged(listener: () => void): () => void;
  // Main looks for a new version now: what came of it is an `UpdateCheck`
  // (@scia/contracts/bridge), and the version, if any, is in `updateOffered`.
  checkForUpdates(): Promise<unknown>;
  // Main restarts to install only while nothing is downloading: what it did is an
  // `UpdateRestart` (@scia/contracts/bridge).
  restartToUpdate(): Promise<unknown>;
  // Main shows the downloaded file of the update a quit could not install in the file manager:
  // the page names nothing. True once main asked the file manager.
  showUpdateFile(): Promise<unknown>;
  // Main asks the engine for the page where the code it gave is confirmed, and opens it in the
  // person's browser: the page names the service, never an address.
  openCodePage(id: string): Promise<unknown>;
  // Main asks the engine which finished files of these downloads go to the system's trash, sends
  // them there, and removes the rows whose file left: the page names downloads by id, never a path.
  trashDownloads(ids: readonly string[]): Promise<unknown>;
  // Main opens Scia's support page, at its fixed address, in the person's browser: the page
  // names nothing.
  openSupportPage(): Promise<unknown>;
  // Main copies a report of a problem — of a failed download, named by its id, or of Scia — and
  // opens GitHub's form for it: `ProblemReport` (@scia/contracts/bridge). It sends nothing.
  reportProblem(id?: string): Promise<unknown>;
  // The next thing opened with Scia from the system: the bytes of a .torrent file, which main reads
  // and tells no path of, a magnet as its text, or null when nothing waits.
  takeOpened(): Promise<unknown>;
  onOpened(listener: () => void): () => void;
  // The window was asked to close, and the person is to say what that does (#740): main says so with
  // nothing more, and the page takes the question (`CloseQuestion`, @scia/contracts/bridge), or null.
  // The answer is a `CloseChoice`, and whether to remember it.
  onCloseAsked(listener: () => void): () => void;
  takeCloseQuestion(): Promise<unknown>;
  closeWindow(choice: CloseChoice, remember: boolean): Promise<unknown>;
  // The row a clicked notification leads to (`RowAsked`, @scia/contracts/bridge), given once, or
  // null: main says that one was clicked, and the page asks which.
  takeRowAsked(): Promise<unknown>;
  onRowAsked(listener: () => void): () => void;
}

declare global {
  interface Window {
    scia?: SciaBridge;
  }
}

// Rejects when no browser took the form.
export async function askToReport(shell: SciaBridge, id?: string): Promise<void> {
  const answer = await shell.reportProblem(id);
  if (answer !== ProblemReport.Opened) throw new Error('No page was opened.');
}

export function bridge(): SciaBridge | undefined {
  return window.scia;
}
