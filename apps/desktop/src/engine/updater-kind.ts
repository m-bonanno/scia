export const UpdaterKind = { Nsis: 'nsis', AppImage: 'appimage', Deb: 'deb' } as const;
export type UpdaterKind = (typeof UpdaterKind)[keyof typeof UpdaterKind];

// Which of electron-updater's updaters a packaged Scia gets, from what its package says it is: the
// .deb by `resources/package-type`, which electron-builder writes and electron-updater reads too
// (electron-updater 6.8.11, out/main.js:51-62); the AppImage by its executable inside the APPDIR its
// runtime mounted (engine/sandbox-guard.ts, isAppImage), not by an APPIMAGE a process can inherit.
// A run that is neither — a linux-unpacked folder — has no updater (ADR 0029).
export function updaterKind({
  platform,
  appImage,
  packageType,
}: {
  platform: string;
  appImage: boolean;
  packageType: string | undefined;
}): UpdaterKind | undefined {
  if (platform === 'win32') return UpdaterKind.Nsis;
  if (platform !== 'linux') return undefined;
  if (packageType === 'deb') return UpdaterKind.Deb;
  return appImage ? UpdaterKind.AppImage : undefined;
}
