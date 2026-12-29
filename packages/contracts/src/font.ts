// The letters of the interface a person chooses from, in the order they are offered: Scia's own, the
// system's, and two known for interfaces (the owner, #723). Which files each is, and what follows it
// for an alphabet it lacks, is apps/renderer/src/fonts.css.
export const Font = {
  Oxanium: 'oxanium',
  System: 'system',
  Inter: 'inter',
  IbmPlexSans: 'ibm-plex-sans',
} as const;
export type Font = (typeof Font)[keyof typeof Font];

export const FONTS: readonly Font[] = Object.values(Font);
export const DEFAULT_FONT: Font = Font.Oxanium;

export const isFont = (value: unknown): value is Font => FONTS.some((font) => font === value);
