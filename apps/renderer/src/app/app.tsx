import { ApiErrorCode, inBatches, type LinkPlace, type Settings } from '@scia/contracts';
import {
  FolderChange,
  isFolderChange,
  isRowAsked,
  isTrashAnswer,
  isUpdateCheck,
  isUpdateState,
  UpdateCheck,
  type UpdateState,
  isFolderForLinks,
} from '@scia/contracts/bridge';
import { AllCommand, allCommand, type FileKind, isUnderWay } from '@scia/core';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Button, Grid, SROnly, Stack } from '@viraui/react';
import { ListChecks, Play } from 'lucide-react';
import { useFocusHandedOn } from '@/components/focus-handed-on.ts';
import { useSpins } from '@/components/press-spins.ts';
import { ScrollRoom } from '@/components/scroll-room.tsx';
import { AccountPage } from '@/features/account/account-page.tsx';
import { rowsByLink } from '@/features/account/rows-by-link.ts';
import { rowsByMagnet } from '@/features/account/rows-by-magnet.ts';
import { type Added, AddBar } from '@/features/downloads/add-bar.tsx';
import { type Pasted, pastedIn } from '@/features/downloads/pasted.ts';
import { PauseAll } from '@/features/downloads/pause-all.tsx';
import { ClearCompleted } from '@/features/downloads/clear-completed.tsx';
import { namesByRow, namesOf } from '@/features/downloads/copied-names.ts';
import { DownloadList } from '@/features/downloads/download-list.tsx';
import type { RowActions } from '@/features/downloads/download-row.tsx';
import type { BundleActions } from '@/features/downloads/bundle-row.tsx';
import type { MagnetActions } from '@/features/downloads/magnet-row.tsx';
import { FilterTabs, type FilterTabsHandle } from '@/features/downloads/filter-tabs.tsx';
import { countByFilter, Filter, matchesEntry } from '@/features/downloads/filters.ts';
import type { GroupActions } from '@/features/downloads/group-row.tsx';
import { KindMenu, type KindMenuHandle } from '@/features/downloads/kind-menu.tsx';
import { entriesOf } from '@/features/downloads/list-entries.ts';
import {
  bundleShown,
  isNarrowed,
  magnetShown,
  narrowEntry,
  narrowingOf,
} from '@/features/downloads/narrowing.ts';
import { ALL_WORDS, scopeActions, scopedCommand, wordsOf } from '@/features/downloads/scope.ts';
import { SearchField, type SearchFieldHandle } from '@/features/downloads/search-field.tsx';
import { barActions, type ByKind, failedKeys } from '@/features/downloads/bar-actions.ts';
import type { SelectionBarHandle } from '@/features/downloads/action-bar.tsx';
import { SelectionBar } from '@/features/downloads/selection-bar.tsx';
import { everyItem, shownRows } from '@/features/downloads/selection.ts';
import {
  chipsOf,
  entriesOfSite,
  keepsWaiting,
  placesShown,
} from '@/features/downloads/site-chips.ts';
import { SiteChipsRow } from '@/features/downloads/site-chips-row.tsx';
import { formatCount } from '@/lib/format.ts';
import {
  actionSentence,
  allSentence,
  type BarAction,
  copiedSentence,
  matchSentence,
  selectedSentence,
  SITE_OFF,
  startedNowSentence,
} from '@/features/downloads/selection-status.ts';
import { shownName } from '@/features/downloads/shown-name.ts';
import { isPressAround } from '@/features/downloads/use-row-grid.ts';
import { rowKeyOf } from '@/features/downloads/row-place.ts';
import { sendTorrents, useFilesDropped, useOpened } from '@/features/downloads/torrents.ts';
import { useSelection } from '@/features/downloads/use-selection.ts';
import { personRemovals, useListStatus } from '@/features/downloads/use-list-status.ts';
import { SAY_LATER_MS, useStatus } from '@/features/downloads/use-status.ts';
import { EngineAway } from '@/features/notices/engine-away.tsx';
import { Notices } from '@/features/notices/notices.tsx';
import { useNotices } from '@/features/notices/use-notices.tsx';
import { CloseQuestion } from '@/features/close/close-question.tsx';
import { SettingsDialog, type SettingsLayer } from '@/features/settings/settings-dialog.tsx';
import type { CheckedUpdate } from '@/features/settings/update-row.tsx';
import { useLearnedSettings } from '@/features/settings/use-learned-settings.ts';
import { UpdateOffer } from '@/features/update/update-offer.tsx';
import { api, ApiError, type HowAdded } from '@/lib/api.ts';
import { askToReport, bridge } from '@/lib/bridge.ts';
import { Connection, useLive } from '@/lib/live.ts';
import {
  bundleActionMessage,
  ENGINE_UNREACHABLE,
  errorMessage,
  fieldNotTakenMessage,
  FOLDER_CHANGED,
  LINK_CUT_AT_SPACE,
  FOLDER_OF_ONE_NOT_CHANGED,
  FOLDER_FORGOTTEN,
  FOLDER_NOT_ASKED,
  FOLDER_REFUSED,
  FOLDER_TOO_LATE,
  TRASH_NOT_DONE,
  trashRefusedMessage,
  magnetActionMessage,
  OPENED_MAGNET_NOT_TAKEN,
  openedMessage,
  pastedNotTakenMessage,
  REPORT_PAGE_NOT_OPENED,
  torrentsNotTakenMessage,
  updateNotInstalledNotice,
} from '@/lib/messages.ts';
import { wearFont } from '@/lib/font.ts';
import { tellMainTheTheme, wearTheme } from '@/lib/theme.ts';
import { useJustWidened } from './just-widened.ts';
import { type Trail, useStillRows, type View } from './still-rows.ts';
import { TitleBar } from './title-bar.tsx';

// What the engine answers a press of the bar: how many it acted on, and of a removal how many
// unfinished downloads it deleted.
interface Answer {
  readonly count: number;
  readonly unfinished?: number;
  readonly sentBack?: readonly string[];
}

// One request for each kind of row the bar acts on, for the kinds it holds.
function askByKind(
  ids: ByKind,
  ask: { readonly [Kind in keyof ByKind]: (ids: readonly string[]) => Promise<Answer> },
): Promise<Answer>[] {
  return (['downloads', 'magnets', 'bundles'] as const)
    .filter((kind) => ids[kind].length > 0)
    .map((kind) => ask[kind](ids[kind]));
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

// Nothing offered, nothing a quit could not install: before main answers, and for an answer
// that is not one.
const NO_UPDATE: UpdateState = {
  selfUpdating: false,
  offered: null,
  notInstalled: null,
  coming: null,
};

export function App(): ReactNode {
  const live = useLive();
  // The rows the person asked to remove: their leaving says nothing (#336).
  const [removals] = useState(personRemovals);
  const [filter, setFilter] = useState<Filter>(Filter.All);
  // What narrows the list besides the filter (#489): in memory only.
  const [searchText, setSearchText] = useState('');
  const [kind, setKind] = useState<FileKind | null>(null);
  const [site, setSite] = useState<LinkPlace | null>(null);
  // How many times the site turned itself off, for what tells it from the person's own hand (#900).
  const [wentOff, setWentOff] = useState(0);
  // And how many of them left it alone in the list, whose rows are then the same.
  const [leftAlone, setLeftAlone] = useState(0);
  // How many times something else than the person's own hand on them emptied the three.
  const [emptied, setEmptied] = useState(0);
  const emptyScope = useCallback(() => {
    setSearchText('');
    setKind(null);
    setSite(null);
    setEmptied((times) => times + 1);
  }, []);
  const trail = useRef<Trail>([]);
  const searchField = useRef<SearchFieldHandle>(null);
  const kindMenu = useRef<KindMenuHandle>(null);
  const engineAway = live.connection === Connection.Offline;
  const { manager, tell } = useNotices(engineAway ? ENGINE_UNREACHABLE : null);
  const [noticesHeight, setNoticesHeight] = useState(0);
  // Whether a press of the pointer is in this task: the focus it gives is not scrolled.
  const pressing = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsLayer, setSettingsLayer] = useState<SettingsLayer | null>(null);
  // "Downloads at once" as the engine last said it: the bar's Start now counts what it can start.
  const [maxConcurrent, setMaxConcurrent] = useState<number | null>(null);
  // Whether AllDebrid is connected, from the last ask: it offers the page of its account, and the
  // field names magnets.
  const [connected, setConnected] = useState(false);
  // The page of the account, in the list's place (docs/adr/0032-the-alldebrid-page.md).
  const [accountOpen, setAccountOpen] = useState(false);
  // Each close of Settings, where a key may have been mended: the page asks again at once.
  const [settingsClosed, setSettingsClosed] = useState(0);
  const accountToggle = useRef<HTMLButtonElement>(null);
  const connectedAsks = useRef(0);

  const report = useCallback(
    (error: unknown) => {
      tell(errorMessage(error));
    },
    [tell],
  );

  const sayOpened = useCallback(
    (what: 'file' | 'folder', asked: Promise<unknown>) => {
      const say = (answer?: unknown) => {
        const message = openedMessage(what, answer);
        if (message !== null) tell(message);
      };
      asked.then(say, () => {
        say();
      });
    },
    [tell],
  );

  // The update a quit would install, as main says it: asked at the start, whenever main says it
  // changed, and whenever the settings are learned — a beta is offered only while its switch is on.
  // Only the last ask is kept, and whoever waits for one before it gets its answer. With it, the
  // update a quit before could not install (#455): said once as a notice, and its offer installs by
  // hand.
  const [update, setUpdate] = useState<UpdateState>(NO_UPDATE);
  const lastAsk = useRef<Promise<UpdateState>>(Promise.resolve(NO_UPDATE));
  const toldNotInstalled = useRef<string | null>(null);
  const askOffer = useCallback((): Promise<UpdateState> => {
    const shell = bridge();
    if (shell === undefined) return lastAsk.current;
    const asked: Promise<UpdateState> = shell
      .updateOffered()
      .then(
        (answer) => (isUpdateState(answer) ? answer : NO_UPDATE),
        () => NO_UPDATE,
      )
      .then((state) => {
        if (asked !== lastAsk.current) return lastAsk.current;
        setUpdate(state);
        return state;
      });
    lastAsk.current = asked;
    return asked;
  }, []);
  // A press in Settings (#916): what main answered, and what is true of the update after it. What
  // failed is said there, by the button.
  const checkForUpdates = useCallback(async (): Promise<CheckedUpdate> => {
    const shell = bridge();
    const answer =
      shell === undefined
        ? UpdateCheck.Nothing
        : await shell.checkForUpdates().then(
            (said) => (isUpdateCheck(said) ? said : UpdateCheck.Failed),
            () => UpdateCheck.Failed,
          );
    return { answer, update: await askOffer() };
  }, [askOffer]);
  useEffect(() => {
    const { notInstalled } = update;
    if (notInstalled === null || toldNotInstalled.current === notInstalled) return;
    toldNotInstalled.current = notInstalled;
    tell(updateNotInstalledNotice(notInstalled));
  }, [update, tell]);
  useEffect(() => {
    const shell = bridge();
    if (shell === undefined) return undefined;
    void askOffer();
    return shell.onUpdateChanged(() => {
      void askOffer();
    });
  }, [askOffer]);

  // Main asks the engine the window's theme itself, and an ask that failed left the window in the
  // theme it started in: once the page learned the settings after reaching the engine, it tells
  // main, also for the theme it already wears (#59).
  const themeUntold = useRef(false);
  const keepSettings = useCallback(
    (kept: Settings) => {
      void askOffer();
      setMaxConcurrent(kept.maxConcurrentDownloads);
      wearFont(kept.font);
      const told = wearTheme(kept.theme);
      // Once: main keeps only its last ask's answer, and a second ask that failed would lose it.
      if (themeUntold.current) {
        themeUntold.current = false;
        if (!told) tellMainTheTheme();
      }
    },
    [askOffer],
  );
  const { settings, learn } = useLearnedSettings(keepSettings);

  // Learned when the engine is reached, whenever Settings closes, where a service is connected or
  // let go, and when the engine's events say the services changed; an answer to an ask that is no
  // longer the last is not kept.
  const learnConnected = useCallback(() => {
    connectedAsks.current += 1;
    const ask = connectedAsks.current;
    api
      .integrations()
      .then((integrations) => {
        if (ask !== connectedAsks.current) return;
        const on = integrations.some((integration) => integration.connected);
        setConnected(on);
        if (!on) setAccountOpen(false);
      })
      // An engine that did not answer: what was learned last stands, and the line that says the
      // engine is not responding says the rest.
      .catch(() => undefined);
  }, []);

  // Drawn at once: the list takes no focus while the account's page is in its place.
  const showList = useCallback(() => {
    flushSync(() => {
      setAccountOpen(false);
    });
  }, []);
  // A disconnection takes the button with the page.
  const accountPage = useFocusHandedOn(() => {
    (accountToggle.current ?? field.current)?.focus();
  });

  // With the page enlarged, where the list is left is also how far the page around it is scrolled:
  // read before the account's page, which may be shorter, takes the list's place.
  const pageRoom = useRef<HTMLElement>(null);
  const listLeftAt = useRef(0);
  useLayoutEffect(() => {
    const area = pageRoom.current;
    if (!accountOpen || area === null) return undefined;
    return () => {
      area.scrollTop = listLeftAt.current;
    };
  }, [accountOpen]);

  // The limit the title bar names and the theme the page wears are the engine's: read when the
  // engine is reached, and again whenever it comes back, in one series with Settings' reads and
  // changes. A read that fails is not reported here: the limit still holds, and Settings, which
  // reports its own read, learns through the same series.
  const reached = live.connection === Connection.Live;
  useEffect(() => {
    if (!reached) return;
    themeUntold.current = true;
    learn(api.settings()).catch(() => undefined);
  }, [reached, learn]);

  // Asked again when the engine says its services changed: a code confirmed once Settings closed
  // connects one with nobody in Settings (#146).
  const services = live.connectedServices.join(' ');
  useEffect(() => {
    if (reached) learnConnected();
  }, [reached, services, learnConnected]);

  // What was added is seen: a search, a kind or a site could hide it, and its name is not known yet.
  // Links added without starting are ready rows, under "All" alone.
  const showAdded = useCallback(
    (ready = false) => {
      showList();
      setFilter((current) => (ready || current === Filter.Completed ? Filter.All : current));
      emptyScope();
      // Nor would it be seen in a list scrolled down, or shown again where it was left: it is the
      // first row (#544, #841).
      trail.current = trail.current.slice(-1);
      if (scroller.current !== null) scroller.current.scrollTop = 0;
    },
    [showList, emptyScope],
  );

  // Links and magnets are sent apart, each in batches of the most the engine takes in one request,
  // one after the other (#142): what is refused, the field keeps, and the rest is taken. From the
  // field, a refusal of what was sent is the field's to say, once, whatever batches were refused;
  // anything else is a notice. A paste on the page, and what the field no longer holds, is told once
  // for each kind the engine refused, saying whether some of it was taken: counted from everything
  // of that kind not taken, whatever the cause.
  const add = useCallback(
    async ({ links, magnets, cut }: Pasted, fromField: boolean, how?: HowAdded): Promise<Added> => {
      const batches = [
        ...inBatches(links).map((batch) => ({ batch, sent: 'links' as const })),
        ...inBatches(magnets).map((batch) => ({ batch, sent: 'magnets' as const })),
      ];
      const refused: string[] = [];
      const notTaken = { links: 0, magnets: 0 };
      const refusedByEngine = { links: 0, magnets: 0 };
      for (const { batch, sent } of batches) {
        try {
          await (sent === 'links'
            ? api.addDownloads(batch, ...(how === undefined ? [] : [how]))
            : api.addMagnets(batch, ...(how?.folder === undefined ? [] : [how.folder])));
        } catch (error) {
          refused.push(...batch);
          notTaken[sent] += batch.length;
          if (!(error instanceof ApiError && error.code === ApiErrorCode.InvalidRequest)) {
            // The one thing an add names that can be gone.
            if (error instanceof ApiError && error.code === ApiErrorCode.Conflict)
              tell(FOLDER_FORGOTTEN);
            else report(error);
            continue;
          }
          refusedByEngine[sent] += batch.length;
        }
      }
      const notices: string[] = [];
      for (const [sent, given] of [
        ['links', links],
        ['magnets', magnets],
      ] as const) {
        if (refusedByEngine[sent] === 0) continue;
        const how = fromField ? 'sent' : 'pasted';
        const notice = pastedNotTakenMessage(sent, notTaken[sent], given.length, how);
        if (fromField) notices.push(notice);
        else tell(notice);
      }
      const all = links.length + magnets.length;
      if (refused.length < all) showAdded(how?.start === false);
      if (refused.length === 0) {
        if (cut) tell(LINK_CUT_AT_SPACE);
        return { taken: true };
      }
      return {
        taken: false,
        refusal: notices.length === 0 ? null : fieldNotTakenMessage(refused.length),
        notices,
        left: refused.length < all ? refused.join(' ') : null,
      };
    },
    [report, tell, showAdded],
  );

  // The folder of links not added yet, by its id; null when none was chosen, and why is said here.
  const chooseFolder = useCallback(async (): Promise<string | null> => {
    try {
      const answer = await bridge()?.chooseFolderForLinks();
      if (isFolderForLinks(answer)) return answer.folder;
      if (answer === FolderChange.Refused) tell(FOLDER_REFUSED);
      else if (answer !== FolderChange.Kept) tell(FOLDER_NOT_ASKED);
    } catch {
      tell(FOLDER_NOT_ASKED);
    }
    return null;
  }, [tell]);

  const addTorrents = useCallback(
    async (files: readonly File[]) => {
      const { taken, refused, error } = await sendTorrents(files);
      for (const why of [ApiErrorCode.NotATorrent, ApiErrorCode.TorrentTooLarge] as const) {
        if (refused[why] > 0) tell(torrentsNotTakenMessage(why, refused[why], files.length));
      }
      if (error !== null) report(error);
      if (taken > 0) showAdded();
    },
    [report, tell, showAdded],
  );
  useFilesDropped(addTorrents);
  const addOpenedMagnet = useCallback(
    async (magnet: string) => {
      try {
        await api.addMagnets([magnet]);
        showAdded();
      } catch (error) {
        if (error instanceof ApiError && error.code === ApiErrorCode.InvalidRequest)
          tell(OPENED_MAGNET_NOT_TAKEN);
        else report(error);
      }
    },
    [report, tell, showAdded],
  );
  useOpened(reached, addTorrents, addOpenedMagnet);

  // A link on the clipboard is a download one keystroke away: Ctrl+V anywhere but in a field.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTextField(event.target)) return;
      const pasted = pastedIn(event.clipboardData?.getData('text/plain') ?? '');
      if (pasted.links.length > 0 || pasted.magnets.length > 0) void add(pasted, false);
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [add]);

  // ViraUI prevents every key but Tab on a button that does nothing for now, and with the key goes
  // what the browser does of it: the paste above, and the copy of the rows. It is not told of these.
  useEffect(() => {
    const keep = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !['c', 'v'].includes(event.key.toLowerCase()))
        return;
      if (event.target instanceof Element && event.target.matches('button[aria-disabled="true"]')) {
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', keep, true);
    return () => {
      window.removeEventListener('keydown', keep, true);
    };
  }, []);

  // Ctrl/Cmd+F finds a download (#489); while Settings is open the list is out of reach.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      // An open menu has the keys, as Settings has.
      const inMenu = event.target instanceof Element && event.target.closest('[role="menu"]');
      if (settingsOpen || inMenu) return;
      showList();
      searchField.current?.open();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen, showList]);

  // Main moves the finished files of the ids to the system's trash, and says what it refused: the
  // rows it refused stay (#491). Undefined in a browser tab.
  const trashFiles = useMemo(() => {
    const shell = bridge();
    if (shell === undefined) return undefined;
    return (ids: readonly string[]) => {
      removals
        .removing(ids, shell.trashDownloads(ids))
        .then((answer) => {
          if (!isTrashAnswer(answer)) throw new Error('Not an answer of the trash.');
          if (answer.refused > 0) tell(trashRefusedMessage(answer.refused));
        })
        .catch(() => {
          tell(TRASH_NOT_DONE);
        });
    };
  }, [tell, removals]);

  const actions = useMemo((): Omit<RowActions, 'startNow' | 'chooseFolder'> => {
    const shell = bridge();
    return {
      start: (id) => {
        api.start(id).catch(report);
      },
      pause: (id) => {
        api.pause(id).catch(report);
      },
      resume: (id) => {
        api.resume(id).catch(report);
      },
      limitSpeed: (id, limit) => {
        api.limitSpeed(id, limit).catch(report);
      },
      remove: (id) => {
        removals.removing([id], api.remove(id)).catch(report);
      },
      trash:
        trashFiles === undefined
          ? undefined
          : (id) => {
              trashFiles([id]);
            },
      reveal:
        shell === undefined
          ? undefined
          : (id) => {
              sayOpened('file', shell.revealDownload(id));
            },
      open:
        shell === undefined
          ? undefined
          : (id) => {
              sayOpened('file', shell.openDownload(id));
            },
      reportProblem:
        shell === undefined
          ? undefined
          : (id) => {
              askToReport(shell, id).catch(() => {
                tell(REPORT_PAGE_NOT_OPENED);
              });
            },
    };
  }, [report, tell, sayOpened, trashFiles, removals]);

  const bundleActions = useMemo(
    (): BundleActions => ({
      start: (id, files) => {
        return api.startBundle(id, files).then(
          () => true,
          (error: unknown) => {
            tell(bundleActionMessage(error, 'start'));
            return false;
          },
        );
      },
      retry: (id) => {
        api.retryBundle(id).catch((error: unknown) => {
          tell(bundleActionMessage(error, 'retry'));
        });
      },
      remove: (id) => {
        removals.removing([id], api.removeBundle(id)).catch((error: unknown) => {
          tell(bundleActionMessage(error, 'remove'));
        });
      },
    }),
    [tell, removals],
  );

  // Each acts on a group's files in one request (#214).
  const groupActions = useMemo((): GroupActions => {
    const shell = bridge();
    return {
      pause: (ids) => {
        api.pauseMany(ids).catch(report);
      },
      resume: (ids) => {
        api.resumeMany(ids).catch(report);
      },
      retry: (ids) => {
        api.retryMany(ids).catch(report);
      },
      remove: (ids) => {
        removals.removing(ids, api.removeMany(ids)).catch(report);
      },
      trash: trashFiles,
      openFolder:
        shell === undefined
          ? undefined
          : (groupId) => {
              sayOpened('folder', shell.openGroupFolder(groupId));
            },
    };
  }, [report, sayOpened, trashFiles, removals]);

  // Whether a group is open is kept in memory only: a reload starts with every group closed.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggleGroup = useCallback((groupId: string) => {
    setExpanded((open) => {
      const next = new Set(open);
      if (!next.delete(groupId)) next.add(groupId);
      return next;
    });
  }, []);
  // A group that left the list is forgotten, as the list changes.
  const [groupsSeen, setGroupsSeen] = useState(live.groups);
  if (groupsSeen !== live.groups) {
    setGroupsSeen(live.groups);
    const listed = new Set(live.groups.map((group) => group.id));
    if ([...expanded].some((id) => !listed.has(id))) {
      setExpanded(new Set([...expanded].filter((id) => listed.has(id))));
    }
  }

  const magnetActions = useMemo(
    (): MagnetActions => ({
      retry: (id) => {
        api.retryMagnet(id).catch((error: unknown) => {
          tell(magnetActionMessage(error));
        });
      },
      remove: (id) => {
        removals.removing([id], api.removeMagnet(id)).catch((error: unknown) => {
          tell(magnetActionMessage(error));
        });
      },
    }),
    [tell, removals],
  );

  const entries = useMemo(
    () => entriesOf(live.downloads, live.groups),
    [live.downloads, live.groups],
  );
  const narrowing = useMemo(() => narrowingOf(searchText, kind), [searchText, kind]);
  const matching = useMemo(
    () => entries.flatMap((entry) => narrowEntry(entry, narrowing) ?? []),
    [entries, narrowing],
  );
  const matchingMagnets = useMemo(
    () => live.magnets.filter((magnet) => magnetShown(magnet, narrowing)),
    [live.magnets, narrowing],
  );
  const matchingBundles = useMemo(
    () => live.bundles.filter((bundle) => bundleShown(bundle, narrowing)),
    [live.bundles, narrowing],
  );
  const waiting = matchingMagnets.length + matchingBundles.length;
  const places = useMemo(
    () => placesShown({ entries: matching, waiting, filter }),
    [matching, waiting, filter],
  );
  const chips = chipsOf(places);
  // A site with no chip has nothing left to show: it turns itself off, and does not come back.
  if (site !== null && !chips.some(({ place }) => place === site)) {
    setSite(null);
    setWentOff(wentOff + 1);
    if (places.some(({ place }) => place === site)) setLeftAlone(leftAlone + 1);
  }
  // What the site leaves of what the search and the kind do.
  const narrowed = useMemo(() => entriesOfSite(matching, site), [matching, site]);
  const shownMagnets = useMemo(
    () => (keepsWaiting(site) ? matchingMagnets : []),
    [matchingMagnets, site],
  );
  const shownBundles = useMemo(
    () => (keepsWaiting(site) ? matchingBundles : []),
    [matchingBundles, site],
  );
  // Newest first: what was just added is what the eye looks for. A group's files keep their order.
  const visible = useMemo(
    () => narrowed.filter((entry) => matchesEntry(filter, entry)).reverse(),
    [narrowed, filter],
  );
  // The rows as the list draws them: what can be selected now. Kept in memory only.
  const rows = useMemo(
    () =>
      shownRows({
        bundles: shownBundles,
        magnets: shownMagnets,
        entries: visible,
        expanded,
        filter,
      }),
    [shownBundles, shownMagnets, visible, expanded, filter],
  );
  // Said for the person's own gestures only: rows that leave by themselves say nothing, or "None
  // selected" would follow "Removed 5 from the list." as the removed rows leave.
  const status = useStatus();
  const { say, sayLater } = status;
  useListStatus(live, removals, status.follow);
  const statusRegion = (
    <SROnly role="status" render={<p />}>
      {status.text === '' ? null : <span key={status.said}>{status.text}</span>}
    </SROnly>
  );
  const onGesture = useCallback(
    (count: number) => {
      sayLater(selectedSentence(count));
    },
    [sayLater],
  );
  const selection = useSelection(rows, onGesture);
  const copied = useCallback(
    (lines: number) => {
      say(copiedSentence(lines));
    },
    [say],
  );
  // One press sends a request for each kind of row it acts on, and says one sentence once every
  // answer is in, counted from all of them; each refusal is a notice.
  const actOnSelected = useCallback(
    (action: BarAction, asks: readonly Promise<Answer>[]) => {
      void Promise.allSettled(asks).then((answers) => {
        let count = 0;
        let unfinished = 0;
        let sentBack = 0;
        for (const answer of answers) {
          if (answer.status === 'rejected') {
            report(answer.reason);
            continue;
          }
          count += answer.value.count;
          unfinished += answer.value.unfinished ?? 0;
          sentBack += answer.value.sentBack?.length ?? 0;
        }
        const sentence = actionSentence(action, { count, unfinished, sentBack });
        if (sentence !== null) say(sentence);
      });
    },
    [report, say],
  );
  // The names are read from the list as the answer lands: the press's own list may be older.
  const downloadsNow = useRef(live.downloads);
  useEffect(() => {
    downloadsNow.current = live.downloads;
  }, [live.downloads]);
  const rowActions = useMemo(
    (): RowActions => ({
      ...actions,
      chooseFolder:
        bridge() === undefined
          ? undefined
          : (id) => {
              bridge()
                ?.chooseFolderOf(id)
                .then((change) => {
                  if (!isFolderChange(change)) throw new Error('Not an answer about a folder.');
                  if (change === FolderChange.Changed) say(FOLDER_CHANGED);
                  else if (change === FolderChange.Refused) tell(FOLDER_REFUSED);
                  else if (change === FolderChange.TooLate) tell(FOLDER_TOO_LATE);
                })
                .catch(() => {
                  tell(FOLDER_OF_ONE_NOT_CHANGED);
                });
            },
      startNow: (id) => {
        api
          .startNow(id)
          .then(({ count, sentBack }) => {
            const nameOf = (wanted: string) => {
              const download = downloadsNow.current.find((each) => each.id === wanted);
              return download === undefined ? [] : [shownName(download)];
            };
            const sentence = startedNowSentence(
              count === 0 ? null : (nameOf(id)[0] ?? null),
              sentBack.flatMap(nameOf),
            );
            if (sentence !== null) say(sentence);
          })
          .catch(report);
      },
    }),
    [actions, report, say, tell],
  );
  // What takes a focus left on nothing.
  const home = () => field.current;
  const shell = bridge();
  const bytesPerSecond = live.downloads.reduce((sum, download) => sum + download.bytesPerSecond, 0);
  // While a search, a kind or a site is on, the buttons act on what it keeps, whatever the tab shows
  // of it; with none, on the whole list (#924).
  const scoped = isNarrowed(narrowing) || site !== null;
  const scopeKey = JSON.stringify([kind, narrowing.words, site]);
  const inScope = scopeActions(narrowed);
  const buttonWords = wordsOf({ site, narrowed: isNarrowed(narrowing) });
  const hasReady = inScope.start.length > 0;
  // Not where the rows it starts are never seen (the owner, #134).
  const offersStartAll = hasReady && filter !== Filter.Completed;
  const [startingAll, setStartingAll] = useState(false);
  const startSpins = useSpins(startingAll);
  // "Start all" leaves the page under its own press. Decided when it leaves, from where the focus
  // is then: a focus left on nothing goes to the filter in use, beside it; one that went anywhere
  // else stays where it is. A kind chosen that takes the button away gives the focus back to its
  // own menu, and a chip pressed has it.
  const filterTabs = useRef<FilterTabsHandle>(null);
  const readyScope = useRef({ scopeKey, wentOff });
  useEffect(() => {
    const before = readyScope.current;
    readyScope.current = { scopeKey, wentOff };
    const chosen = before.scopeKey !== scopeKey && before.wentOff === wentOff;
    if (hasReady || chosen) return;
    if (document.activeElement === null || document.activeElement === document.body) {
      filterTabs.current?.focus();
    }
  }, [hasReady, scopeKey, wentOff]);
  // And "Clear completed", which says itself whether it held the focus as it left, and the list,
  // whose last row left under it.
  const focusFilter = useCallback(() => {
    filterTabs.current?.focus();
  }, []);
  const wholeCommand = allCommand(live);
  const pauseOrResume = scoped
    ? scopedCommand(inScope, live.paused)
    : wholeCommand && { command: wholeCommand, whole: true };
  // "Start" goes to the whole list only as the scope is emptied; "Pause" and "Resume" also with
  // nothing left of theirs in it.
  const startWidened = useJustWidened(scopeKey, false, wentOff + emptied);
  const commandWidened = useJustWidened(
    scopeKey,
    scoped && pauseOrResume?.whole === true,
    wentOff + emptied,
  );
  const onPauseOrResume = ({ command, whole }: NonNullable<typeof pauseOrResume>) => {
    if (commandWidened()) return Promise.resolve();
    const pausing = command === AllCommand.Pause;
    const asked = whole
      ? (pausing ? api.pauseAll() : api.resumeAll()).then(({ count }) =>
          allSentence(command, count),
        )
      : (pausing ? api.pauseMany(inScope.pause) : api.resumeMany(inScope.resume)).then(
          ({ count }) => actionSentence(command, { count, unfinished: 0 }),
        );
    return asked
      .then((sentence) => {
        if (sentence !== null) say(sentence);
      })
      .catch(report);
  };
  const allHolder = useFocusHandedOn(focusFilter);
  // The tabs count what the search, the kind and the site leave.
  const counts = countByFilter(narrowed, shownMagnets.length + shownBundles.length);
  const waitingShown = filter === Filter.Completed ? 0 : shownMagnets.length + shownBundles.length;
  const rowsShown = visible.length + waitingShown;
  const ready = counts.all - counts.active - counts.completed;
  const otherTab =
    filter === Filter.Active && counts.completed > 0
      ? { tab: Filter.Completed, count: counts.completed }
      : filter === Filter.Completed && counts.active > 0
        ? { tab: Filter.Active, count: counts.active }
        : filter !== Filter.All && ready > 0
          ? { tab: Filter.All, count: ready }
          : null;

  // How many rows match, said once the typing pauses, after whatever was said before (#489).
  // Read when the pause ends, not when it begins: the list changes under it four times a second.
  const shownCount = useRef(rowsShown);
  useLayoutEffect(() => {
    shownCount.current = rowsShown;
  });
  const { follow } = status;
  const saidOff = useRef(wentOff);
  useEffect(() => {
    if (saidOff.current !== wentOff) {
      saidOff.current = wentOff;
      follow(SITE_OFF);
    }
    if (!scoped) return undefined;
    const pause = setTimeout(() => {
      follow(matchSentence(shownCount.current));
    }, SAY_LATER_MS);
    return () => {
      clearTimeout(pause);
    };
  }, [searchText, kind, site, wentOff, scoped, follow]);

  const liveRows = useMemo(
    () => ({
      downloads: new Map(live.downloads.map((download) => [download.id, download])),
      magnets: new Map(live.magnets.map((magnet) => [magnet.id, magnet])),
      bundles: new Map(live.bundles.map((bundle) => [bundle.id, bundle])),
    }),
    [live.downloads, live.magnets, live.bundles],
  );
  const selecting = selection.selected.size > 0;
  const failed = useMemo(() => failedKeys(everyItem(rows), liveRows), [rows, liveRows]);
  const selectFailed = `Select ${formatCount(failed.length)} failed`;
  const words = narrowing.words.join(' ');
  const view = useMemo(
    (): View => [filter === Filter.All ? '' : filter, kind ?? '', words, site ?? ''],
    [filter, kind, words, site],
  );
  const lineAbove = useStillRows(selecting, view, trail, scroller, leftAlone);
  const selectionBar = useRef<SelectionBarHandle>(null);
  const askRemove = useCallback(() => {
    selectionBar.current?.askRemove();
  }, []);
  // The bar leaves with the focus in it — "Select none", Escape, its Remove: the filter in use,
  // drawn again in the same change, takes it.
  const barHolder = useFocusHandedOn(() => {
    filterTabs.current?.focus();
  });

  const focusLine = () => {
    if (selectionBar.current === null) focusFilter();
    else selectionBar.current.focus();
  };
  // "Select failed" leaves as the bar comes, or as what failed does.
  const failedHolder = useFocusHandedOn(focusLine);
  const chipsHolder = useFocusHandedOn(focusLine);

  // The bar takes the filters' place, and the focus with the one that had it.
  useLayoutEffect(() => {
    if (selecting && document.activeElement === document.body) searchField.current?.fold();
  }, [selecting]);

  // Where each magnet of the account is in the list, for its page to say and to lead to.
  const inList = useMemo(
    () => rowsByMagnet(live.downloads, live.magnets),
    [live.downloads, live.magnets],
  );
  const linksInList = useMemo(() => rowsByLink(live.downloads), [live.downloads]);
  // The list is on the page under it: a row not there is one the filter, the search, the kind or the
  // site leaves out.
  const showRow = useCallback(
    (key: string) => {
      const row = () => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);
      flushSync(() => {
        setAccountOpen(false);
        if (row() !== null) return;
        setFilter(Filter.All);
        emptyScope();
      });
      // Under Settings the page takes no focus, which is what scrolls: the row is there as it closes.
      row()?.scrollIntoView({ block: 'nearest' });
      row()?.focus();
    },
    [emptyScope],
  );

  // A notification clicked leads to its row (#57), also one clicked while the page loaded. A row
  // removed since changes nothing.
  const leadToRow = useEffectEvent((asked: unknown) => {
    if (!isRowAsked(asked)) return;
    const rows = asked.kind === 'group' ? live.groups : live.downloads;
    if (rows.some((row) => row.id === asked.id)) showRow(rowKeyOf(asked.kind, asked.id));
  });
  useEffect(() => {
    const shell = bridge();
    if (shell === undefined || !reached) return undefined;
    const take = () => {
      shell.takeRowAsked().then(
        (asked) => {
          leadToRow(asked);
        },
        () => undefined,
      );
    };
    take();
    return shell.onRowAsked(take);
  }, [reached]);

  // How tall the notices are, for the room every area that scrolls beneath them keeps under its
  // end (`room-under-notices` in styles.css). Settings, drawn outside this element, is told on its own.
  const noticesRoom = { '--notices-height': `${String(noticesHeight)}px` } as CSSProperties;

  return (
    <Stack
      className="page"
      // ViraUI hides it from a screen reader alone while Settings is open: after a press beside the
      // sheet, Shift+Tab would walk into the list, and its keys would delete.
      inert={settingsOpen}
      style={noticesRoom}
      // Chromium keeps what Tab moves to clear of that room, but not a focus the page moves itself
      // onto a control already in the scrollport: `nearest` does, for both (#143). Not the focus a
      // press of the pointer gives, at the press: moved before it is let go, the control would no
      // longer be under the pointer, and the click would be lost (round 2 of #244). Marked at
      // `mousedown`, which comes in the same task as that focus for a mouse, a pen and a finger's
      // tap alike — a tap's `pointerdown` comes before it, a task or more ahead (round 3).
      onMouseDownCapture={() => {
        pressing.current = true;
        setTimeout(() => {
          pressing.current = false;
        });
      }}
      onFocus={(event) => {
        if (noticesHeight > 0 && !pressing.current) {
          event.target.scrollIntoView({ block: 'nearest' });
        }
      }}
    >
      <TitleBar
        paused={live.paused}
        bytesPerSecond={bytesPerSecond}
        speedLimitBytesPerSecond={settings?.speedLimitBytesPerSecond ?? null}
        onOpenSettings={() => {
          setSettingsOpen(true);
        }}
        accountToggleRef={accountToggle}
        {...(connected
          ? {
              account: {
                open: accountOpen,
                onToggle: () => {
                  if (!accountOpen) listLeftAt.current = pageRoom.current?.scrollTop ?? 0;
                  setAccountOpen(!accountOpen);
                },
              },
            }
          : {})}
        beside={
          shell === undefined ? undefined : (
            <UpdateOffer
              version={shell.version}
              offered={update.offered}
              notInstalled={update.offered !== null && update.offered === update.notInstalled}
              downloading={live.downloads.some((download) => isUnderWay(download.status))}
              onRestart={() => shell.restartToUpdate()}
              onShowFile={() => shell.showUpdateFile()}
              onGone={() => {
                void askOffer();
              }}
              home={home}
            />
          )
        }
      />
      {/* With the page enlarged the list keeps a row's height, and what is above it scrolls away
            (#537); at the smallest window a tall notice asks for it too. `useStillRows` alone keeps the
            rows where they are, so the browser's own anchoring is off. */}
      <main className="takes-room">
        <ScrollRoom areaRef={pageRoom} holds="page-room">
          <Stack fullHeight hAlign="center">
            {/* Inside Settings while it is open: a modal dialog leaves the rest of the page out of
              reach of a screen reader, this region with it (#336). */}
            {settingsOpen && settingsLayer !== null
              ? createPortal(statusRegion, settingsLayer.element)
              : statusRegion}
            <Stack enableContainer fullWidth maxWidth="48rem" rowGap="m" hPadding="l" vPadding="m">
              <AddBar
                onAdd={(pasted, how) => add(pasted, true, how)}
                tell={tell}
                chooseFolder={bridge() === undefined ? undefined : chooseFolder}
                inputRef={field}
                takesMagnets={connected}
              />
              {engineAway && <EngineAway />}
            </Stack>
            {/* The list and the account's page, one in the place of the other. The list stays laid
              out under it, out of sight and out of reach (`styles.css`), and comes back as it was. */}
            <Grid
              className="takes-room views"
              templateRows="minmax(0, 1fr)"
              templateColumns="minmax(0, 1fr)"
            >
              <Grid.Item row="1" column="1" inert={accountOpen}>
                <Stack fullHeight hAlign="center">
                  <SROnly render={<h1 />}>Downloads</SROnly>
                  <Stack
                    enableContainer
                    fullWidth
                    maxWidth="48rem"
                    hPadding="l"
                    vPadding={[0, 'm']}
                  >
                    <Stack
                      ref={lineAbove}
                      className="filters-line"
                      direction="row"
                      wrap
                      vAlign="center"
                      columnGap="s"
                      rowGap="s"
                      data-kind={kind ?? undefined}
                      data-site={site ?? undefined}
                      data-long={buttonWords.clear.length > ALL_WORDS.clear.length || undefined}
                      onBlur={(event) => searchField.current?.lineBlurred(event)}
                    >
                      {selecting ? (
                        <div ref={barHolder} className="contents">
                          <SelectionBar
                            ref={selectionBar}
                            actions={barActions(selection.selected, liveRows, maxConcurrent)}
                            onStart={(ids) => {
                              actOnSelected('start', [api.startMany(ids)]);
                            }}
                            onStartNow={(ids) => {
                              actOnSelected('startNow', [api.startNowMany(ids)]);
                            }}
                            onPause={(ids) => {
                              actOnSelected('pause', [api.pauseMany(ids)]);
                            }}
                            onResume={(ids) => {
                              actOnSelected('resume', [api.resumeMany(ids)]);
                            }}
                            onRetry={(ids) => {
                              actOnSelected(
                                'retry',
                                askByKind(ids, {
                                  downloads: api.retryMany,
                                  magnets: api.retryMagnets,
                                  bundles: api.retryBundles,
                                }),
                              );
                            }}
                            onRemove={(ids) => {
                              actOnSelected(
                                'remove',
                                askByKind(ids, {
                                  downloads: (ids) => removals.removing(ids, api.removeMany(ids)),
                                  magnets: (ids) => removals.removing(ids, api.removeMagnets(ids)),
                                  bundles: (ids) => removals.removing(ids, api.removeBundles(ids)),
                                }),
                              );
                            }}
                            onTrash={trashFiles}
                            onSelectNone={selection.none}
                            names={() =>
                              namesOf(
                                rows,
                                selection.selected,
                                namesByRow({
                                  entries: visible,
                                  magnets: shownMagnets,
                                  bundles: shownBundles,
                                }),
                              )
                            }
                            onCopied={copied}
                          />
                        </div>
                      ) : (
                        <FilterTabs
                          ref={filterTabs}
                          filter={filter}
                          counts={counts}
                          onChange={setFilter}
                        />
                      )}
                      {!selecting &&
                        (offersStartAll || failed.length > 1 || inScope.clear.count > 0) && (
                          <Stack direction="row" columnGap="xs">
                            {offersStartAll && (
                              <Button
                                size="s"
                                variant="flat"
                                addon={<Play aria-hidden="true" />}
                                className="folds"
                                data-tip={buttonWords.start}
                                disabled={startingAll}
                                loading={startSpins}
                                onClick={() => {
                                  if (startWidened()) return;
                                  setStartingAll(true);
                                  const asked: Promise<unknown> = scoped
                                    ? api.startMany(inScope.start)
                                    : api.startReady();
                                  asked.catch(report).finally(() => {
                                    setStartingAll(false);
                                  });
                                }}
                              >
                                <span className="word">{buttonWords.start}</span>
                              </Button>
                            )}
                            {/* One row has its own Retry and Remove. */}
                            {failed.length > 1 && (
                              <Button
                                size="s"
                                variant="flat"
                                ref={failedHolder}
                                addon={<ListChecks aria-hidden="true" />}
                                className="folds select-failed"
                                data-tip={selectFailed}
                                onClick={() => {
                                  selection.only(failed);
                                }}
                              >
                                <span className="word">{selectFailed}</span>
                              </Button>
                            )}
                            {/* Last, so that beside the filters it stays put when "Start all" leaves; and
                      the second click of a burst that it slides under only makes it ask. */}
                            {inScope.clear.count > 0 && (
                              <ClearCompleted
                                word={buttonWords.clear}
                                question={buttonWords.question(inScope.clear.count)}
                                about={scopeKey}
                                onClear={() => {
                                  const { ids } = inScope.clear;
                                  // The engine's own "clear completed" leaves a group it is not
                                  // given whole.
                                  const asked: Promise<unknown> = scoped
                                    ? api.removeMany(ids)
                                    : api.clearCompleted(ids);
                                  removals.removing(ids, asked).catch(report);
                                }}
                                onLeaveFocused={focusFilter}
                              />
                            )}
                          </Stack>
                        )}
                      {/* Drawn while rows are selected too: it says why the list is short (#489). */}
                      <Stack
                        className="at-end"
                        direction="row"
                        hAlign="end"
                        vAlign="center"
                        columnGap="s"
                      >
                        {/* Here and not beside "Start all": it would slide under the pointer as that
                            one leaves, and a double click would pause what it had just started. */}
                        {!selecting && pauseOrResume !== undefined && (
                          <div ref={allHolder} className="contents">
                            <PauseAll
                              words={(pauseOrResume.whole ? ALL_WORDS : buttonWords).commands}
                              command={pauseOrResume.command}
                              onPress={() => onPauseOrResume(pauseOrResume)}
                            />
                          </div>
                        )}
                        <KindMenu ref={kindMenu} kind={kind} onChange={setKind} />
                        <SearchField
                          ref={searchField}
                          text={searchText}
                          onText={setSearchText}
                          flexible={!selecting}
                        />
                      </Stack>
                    </Stack>
                  </Stack>
                  {chips.length > 0 && (
                    <Stack
                      fullWidth
                      maxWidth="48rem"
                      hPadding="l"
                      onBlur={(event) => searchField.current?.lineBlurred(event)}
                    >
                      <SiteChipsRow ref={chipsHolder} chips={chips} on={site} onChange={setSite} />
                    </Stack>
                  )}
                  <ScrollRoom
                    areaRef={scroller}
                    className="list-room"
                    holds="room-under-notices"
                    onPointerDown={(event) => {
                      if (isPressAround(event, scroller.current)) selection.none();
                    }}
                  >
                    <Stack hAlign="center">
                      <Stack fullWidth maxWidth="48rem" hPadding="l" vPadding={['xs', 'xl']}>
                        {live.connection !== Connection.Connecting && (
                          <DownloadList
                            entries={visible}
                            magnets={shownMagnets}
                            bundles={shownBundles}
                            filter={filter}
                            site={site}
                            actions={rowActions}
                            groupActions={groupActions}
                            expanded={expanded}
                            onToggle={toggleGroup}
                            magnetActions={magnetActions}
                            bundleActions={bundleActions}
                            onEmptied={focusFilter}
                            selection={selection}
                            onAskRemove={askRemove}
                            onCopied={copied}
                            scroller={scroller}
                            narrowed={{ text: searchText.trim(), kind, otherTab }}
                            takesMagnets={connected}
                            onClearSearch={() => {
                              setSearchText('');
                              searchField.current?.open();
                            }}
                            onShowAllKinds={() => {
                              setKind(null);
                              kindMenu.current?.focus();
                            }}
                          />
                        )}
                      </Stack>
                    </Stack>
                  </ScrollRoom>
                </Stack>
              </Grid.Item>
              {accountOpen && (
                <Grid.Item ref={accountPage} row="1" column="1">
                  <AccountPage
                    again={settingsClosed}
                    inList={inList}
                    linksInList={linksInList}
                    onShow={showRow}
                    onBack={showList}
                    onAddTorrents={addTorrents}
                    tell={tell}
                    say={status.follow}
                    onGesture={onGesture}
                    onCopied={copied}
                  />
                </Grid.Item>
              )}
            </Grid>
          </Stack>
        </ScrollRoom>
      </main>
      {!settingsOpen && <CloseQuestion onError={report} tell={tell} />}
      <SettingsDialog
        ref={setSettingsLayer}
        over={settingsOpen && <CloseQuestion onError={report} tell={tell} />}
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsClosed((times) => times + 1);
          learnConnected();
        }}
        onError={report}
        tell={tell}
        settings={settings}
        learn={learn}
        noticesHeight={noticesHeight}
        engineAway={engineAway}
        update={update}
        checkForUpdates={checkForUpdates}
      />
      {/* Over Settings while it is open: a modal dialog leaves the rest of the page out of reach.
          A focus whose notices are all gone goes to the field, or to the top of the dialog. */}
      <Notices
        manager={manager}
        onHeight={setNoticesHeight}
        home={() => (settingsOpen ? (settingsLayer?.top() ?? null) : home())}
        layer={settingsOpen ? (settingsLayer?.element ?? null) : null}
      />
    </Stack>
  );
}
