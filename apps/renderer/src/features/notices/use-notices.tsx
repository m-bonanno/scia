import { Toast } from '@viraui/react';
import { useCallback, useEffect, useRef, useState } from 'react';

export type NoticesManager = ReturnType<typeof Toast.createToastManager<object>>;

export interface NoticesState {
  readonly manager: NoticesManager;
  readonly tell: (text: string) => void;
}

// `standing` is a sentence the page says for as long as it is true: no notice says it too.
export function useNotices(standing: string | null): NoticesState {
  const [manager] = useState<NoticesManager>(() => Toast.createToastManager<object>());
  const said = useRef(standing);
  useEffect(() => {
    said.current = standing;
    if (standing !== null) manager.close(standing);
  }, [manager, standing]);

  const round = useRef(0);
  const tell = useCallback(
    (text: string) => {
      if (text === said.current) return;
      round.current += 1;
      // Named by its text: told again, it is the same notice, whose time starts again, and a new
      // node, which a screen reader hears again (#321).
      manager.add({
        id: text,
        title: <span key={round.current}>{text}</span>,
        priority: 'high',
      });
    },
    [manager],
  );
  return { manager, tell };
}
