import { formatSpeed } from './format.ts';

const KIB = 1024;
const MIB = 1024 * KIB;
// The values a person chooses from: no number to type, so none to get wrong. The engine takes
// any whole number above its floor; one it has that is not here is shown among these.
const READY_LIMITS: readonly number[] = [
  256 * KIB,
  512 * KIB,
  MIB,
  2 * MIB,
  5 * MIB,
  10 * MIB,
  25 * MIB,
  50 * MIB,
];
const NO_LIMIT = 'none';

// Bytes per second as the value of a choice, null for none, and back.
export const limitValue = (limit: number | null) => (limit === null ? NO_LIMIT : String(limit));
export const limitOfValue = (value: string) => (value === NO_LIMIT ? null : Number(value));

// What may be chosen where `current` is the limit: for all downloads in Settings, for one in its
// row's menu (#42).
export function limitOptions(current: number | null) {
  const limits =
    current === null || READY_LIMITS.includes(current)
      ? READY_LIMITS
      : [...READY_LIMITS, current].toSorted((a, b) => a - b);
  return [
    { value: NO_LIMIT, label: 'No limit' },
    ...limits.map((limit) => ({ value: String(limit), label: formatSpeed(limit) })),
  ];
}
