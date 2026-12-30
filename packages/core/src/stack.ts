const MOST_PLACES = 8;

// Where an error was thrown, as a log a person pastes in public may say it: by function and place in
// Scia's own file, `read (server.cjs:12:3)` as `read server.cjs:12:3`, with no folder (#361).
export function placesOf(stack: string): string[] {
  return [...stack.matchAll(/^ +at (?:([^/\\]+?) \()?(?:.*[/\\])?([^/\\()]+:\d+:\d+)\)?$/gm)]
    .slice(0, MOST_PLACES)
    .map(([, name = '', place = '']) => `${name} ${place}`.trim());
}
