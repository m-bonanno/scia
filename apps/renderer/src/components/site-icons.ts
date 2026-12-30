import { LinkPlace } from '@scia/contracts';
import { createLucideIcon, type LucideIcon } from 'lucide-react';

type Shapes = Parameters<typeof createLucideIcon>[1];
type Shape = Shapes[number];

const path = (d: string): Shape => ['path', { d, key: d }];
const circle = (cx: number, cy: number, r: number): Shape => [
  'circle',
  { cx, cy, r, key: `${String(cx)} ${String(cy)}` },
];
const rect = (x: number, y: number, width: number, height: number, rx: number): Shape => [
  'rect',
  { x, y, width, height, rx, key: `${String(x)} ${String(y)}` },
];

// Drawn by Scia (the owner, #900), on lucide's grid and with its stroke. Each is a symbol of what
// the site is for: never its logo, nor one redrawn.
const SHAPES: Readonly<Record<LinkPlace, Shapes>> = {
  // An answer voted up.
  reddit: [
    path('M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z'),
    path('M12 13V7'),
    path('m9 9.5 3-3 3 3'),
  ],
  // A camera of before the phones.
  instagram: [
    path('M4 8h2l1.5-3h5L14 8h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z'),
    circle(12, 14, 3),
  ],
  // A briefcase.
  linkedin: [
    rect(2, 7, 20, 13, 2),
    path('M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'),
    path('M2 13h20'),
    path('M12 12v2.5'),
  ],
  // Two notes under a double beam.
  tiktok: [
    path('M8.5 18V5.5L20 3v12.5'),
    path('M8.5 10 20 7.5'),
    circle(5.75, 18, 2.75),
    circle(17.25, 15.5, 2.75),
  ],
  // Friends.
  facebook: [
    circle(9, 8, 4),
    path('M2 20.5c0-4 3-6.5 7-6.5s7 2.5 7 6.5'),
    path('M16.5 4.5a4 4 0 0 1 0 7'),
    path('M19 14.5c2 1 3 3.2 3 6'),
  ],
  // A hashtag.
  x: [path('M9.5 3 7 21'), path('M17 3l-2.5 18'), path('M4 8.5h17'), path('M3 15.5h17')],
  // A television with its aerial.
  youtube: [rect(2, 8, 20, 13, 2), path('m7.5 3 4.5 5 4.5-5'), path('M16.5 8v13')],
  // A clapperboard.
  vimeo: [
    path('M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z'),
    path('m3 11-.7-3.4L19.8 3l.8 3.3Z'),
    path('m8.5 6 2.5 3'),
    path('m14 4.5 2.5 3'),
  ],
  // A flame.
  pornhub: [
    path(
      'M12.5 2c.3 4.5 6 6.5 6 12.5a6.5 6.5 0 0 1-13 0c0-2.5 1.2-4.3 2.5-5.5.2 1.7.8 2.7 1.9 3.2C9.5 8.5 9.7 5 12.5 2Z',
    ),
  ],
  // A cloud.
  'google-drive': [
    path('M6.5 19.5a4.5 4.5 0 0 1-.6-8.96 6.5 6.5 0 0 1 12.6 1.1A4 4 0 0 1 18 19.5Z'),
  ],
  // Code.
  github: [path('m7 7-5 5 5 5'), path('m17 7 5 5-5 5'), path('m13.5 4-3 16')],
  // A padlock.
  mega: [rect(4, 11, 16, 10, 2), path('M8 11V7a4 4 0 0 1 8 0v4'), path('M12 15v2')],
  // An open box.
  dropbox: [
    path('M4 11v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8'),
    path('m12 11-3-6-7 3 2 3h16l2-3-7-3Z'),
    path('M12 11v10'),
  ],
  // A sheet to take away.
  mediafire: [
    path('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z'),
    path('M12 9v8'),
    path('m8.5 13.5 3.5 3.5 3.5-3.5'),
  ],
  // A bunker, its slit and the ground over it.
  bunkr: [path('M4 20v-4a8 8 0 0 1 16 0v4'), path('M2 20h20'), path('M9 15h6')],
  // A key.
  alldebrid: [circle(7.5, 16.5, 4.5), path('M10.7 13.3 20.5 3.5'), path('m15.5 8.5 3.5 3.5')],
  // The rest of the web.
  other: [
    circle(12, 12, 10),
    path('M2 12h20'),
    path('M12 2c3 2.8 4.5 6.2 4.5 10S15 19.2 12 22c-3-2.8-4.5-6.2-4.5-10S9 4.8 12 2Z'),
  ],
};

export const SITE_ICONS = Object.fromEntries(
  Object.values(LinkPlace).map((place) => [place, createLucideIcon(place, SHAPES[place])]),
) as Readonly<Record<LinkPlace, LucideIcon>>;
