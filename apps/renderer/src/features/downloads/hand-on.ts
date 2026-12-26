// A row as the list draws it: a file's parent is its group's row, a row of the list's own has none.
export interface PlacedRow {
  readonly key: string;
  readonly parent: string | null;
}

const keysUnder = (rows: readonly PlacedRow[], parent: string | null): string[] =>
  rows.filter((row) => row.parent === parent).map((row) => row.key);

// The row now in the place of `leaving`, among its siblings: the one after the nearest row before
// it that stayed — so a row that took its place, else the one that slid up — else that row.
function inPlaceOf(
  before: readonly string[],
  after: readonly string[],
  leaving: string,
): string | undefined {
  const stayed = new Set(after);
  const kept = before
    .slice(0, Math.max(before.indexOf(leaving), 0))
    .findLast((key) => stayed.has(key));
  if (kept === undefined) return after[0];
  return after[after.indexOf(kept) + 1] ?? kept;
}

// Where the focus goes when the row `leaving` held it: the row now in its place, else the one
// before; a file's, else its group; else the list emptied.
export function handOnTarget(
  before: readonly PlacedRow[],
  after: readonly PlacedRow[],
  leaving: string,
): string {
  if (after.some((row) => row.key === leaving)) return leaving;
  const parent = before.find((row) => row.key === leaving)?.parent ?? null;
  const target = inPlaceOf(keysUnder(before, parent), keysUnder(after, parent), leaving);
  if (target !== undefined) return target;
  if (parent === null) return 'emptied';
  if (after.some((row) => row.key === parent)) return parent;
  return handOnTarget(before, after, parent);
}
