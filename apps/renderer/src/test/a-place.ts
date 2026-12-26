import type { RowPlace } from '@/features/downloads/row-place.ts';

export function aPlace(rowKey: string, overrides: Partial<RowPlace> = {}): RowPlace {
  return {
    rowKey,
    level: 1,
    position: 1,
    of: 1,
    tabStop: false,
    selected: 'none',
    anySelected: false,
    arrives: false,
    rowRef: () => undefined,
    ...overrides,
  };
}
