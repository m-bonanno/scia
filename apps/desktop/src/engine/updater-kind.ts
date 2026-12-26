export const UpdaterKind = { Nsis: 'nsis', AppImage: 'appimage', Deb: 'deb' } as const;
export type UpdaterKind = (typeof UpdaterKind)[keyof typeof UpdaterKind];

// Which of electron-updater's updaters a packaged Scia gets, from what its package says it is: the
// AppImage by its executable inside the APPDIR its runtime mounted (engine/sandbox-guard.ts,
// isAppImage), first — electron-builder writes `resources/package-type` into the resources every
// Linux target shares (app-builder-lib 26.18.0, FpmTarget.js:131-140), so an AppImage can hold
// `deb` too; then the .deb by `package-type` reading `deb`, which electron-updater reads too
// (electron-updater 6.8.11, out/main.js:51-62). A run that is neither has no updater; a
// linux-unpacked folder reads `deb`, and is built at 0.0.0, which updates nothing (ADR 0029).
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
  if (appImage) return UpdaterKind.AppImage;
  return packageType === 'deb' ? UpdaterKind.Deb : undefined;
}
