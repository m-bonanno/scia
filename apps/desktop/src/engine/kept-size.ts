export interface SizedWindow {
  isDestroyed(): boolean;
  getSize(): number[];
  setSize(width: number, height: number): void;
  isMaximized(): boolean;
  once(event: 'resize', listener: () => void): unknown;
  off(event: 'resize', listener: () => void): unknown;
}

const SHOWN_MS = 500;
// More than the shadow takes, and less than a tile does.
const SHADOW_MOST_PX = 40;

// To call right before a hidden window is shown. On Wayland, Electron (44.13.3) then takes the
// shadow it draws around the window off its size once more, and says so with a `resize`: 12 by 22
// pixels at each opening from the tray (#588). A size asked inside that `resize` is lost.
export function keepSizeWhenShown(window: SizedWindow): void {
  if (window.isMaximized()) return;
  const [width = 0, height = 0] = window.getSize();
  const giveBack = () => {
    if (window.isDestroyed()) return;
    const [shownWidth = 0, shownHeight = 0] = window.getSize();
    const lost = [width - shownWidth, height - shownHeight];
    if (lost.every((side) => side >= 0 && side <= SHADOW_MOST_PX)) window.setSize(width, height);
  };
  const afterResize = () => setImmediate(giveBack);
  window.once('resize', afterResize);
  setTimeout(() => window.off('resize', afterResize), SHOWN_MS);
}
