import type { Settings } from '@scia/contracts';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { orderedAsks } from '@/lib/ordered-asks.ts';

type Learn = (ask: Promise<Settings>) => Promise<Settings>;

// What the page learned of the engine's settings, from one series of asks: its own read and
// Settings' reads and changes (#59).
export function useLearnedSettings(onKept: (settings: Settings) => void): {
  readonly settings: Settings | null;
  readonly learn: Learn;
} {
  const [settings, setSettings] = useState<Settings | null>(null);
  const latest = useRef(onKept);
  useLayoutEffect(() => {
    latest.current = onKept;
  });
  const series = useRef<Learn | null>(null);
  const learn = useCallback<Learn>((ask) => {
    series.current ??= orderedAsks<Settings>((kept) => {
      setSettings(kept);
      latest.current(kept);
    });
    return series.current(ask);
  }, []);
  return { settings, learn };
}
