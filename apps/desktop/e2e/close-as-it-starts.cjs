// Required by Electron before main, for a spec that closes the window while it still says that Scia
// is starting: a driver's own ask can come after the engine is ready, which takes it 200 ms.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron's -r takes CommonJS alone
const { app } = require('electron');

app.once('browser-window-created', (_event, window) => {
  // Not as it is made: main listens for its close a moment later.
  setImmediate(() => {
    window.close();
  });
});
