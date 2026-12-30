// Required by Electron before main, for a spec that closes the window while it still says that Scia
// is starting: a driver's own ask can come after the engine is ready, which takes it 200 ms.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron's -r takes CommonJS alone
const { app } = require('electron');

app.once('browser-window-created', (_event, window) => {
  // Asked until the window says it: on CI one asked as it was being shown told main nothing.
  const close = () => {
    if (isHeard || window.isDestroyed()) return;
    window.close();
    setTimeout(close, 10);
  };
  let isHeard = false;
  window.once('close', () => {
    isHeard = true;
  });
  // Not as it is made: main listens for its close a moment later.
  setImmediate(close);
});
