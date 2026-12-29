import type { Font } from '@scia/contracts/font';

// The page wears the letters named on <html> (fonts.css): the engine names them in the page it
// serves, this names them again when the person chooses others.
export function wearFont(font: Font): void {
  document.documentElement.dataset.font = font;
}
