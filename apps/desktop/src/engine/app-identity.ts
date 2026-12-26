// Who the app says it is to the operating system. Kept equal to `appId` in electron-builder.yml
// by app-identity.test.ts.
export const APP_ID = 'app.scia.desktop';

// Windows resolves an id through the Start menu shortcut that carries it: a run that is not
// packaged must not claim the installed app's (#199).
export function windowsAppId({ packaged }: { packaged: boolean }): string {
  return packaged ? APP_ID : `${APP_ID}.dev`;
}
