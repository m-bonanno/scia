import type { Theme } from '@scia/contracts/theme';
import { bridge } from './bridge.ts';

// The page wears the theme named on <html> (themes.css). The engine names it in the page it
// serves; this names it again when the person chooses another, and where no engine served the
// page (development). Says whether it told main.
export function wearTheme(theme: Theme): boolean {
  const page = document.documentElement;
  if (page.dataset.theme === theme) return false;
  page.dataset.theme = theme;
  tellMainTheTheme();
  return true;
}

// The window's own colours follow. A shell that fails to follow changes nothing here: the page
// wears the theme all the same, and main logs why the window does not.
export function tellMainTheTheme(): void {
  bridge()
    ?.themeChanged()
    .catch(() => undefined);
}
