import { PORT_TAKEN_EXIT_CODE } from '@scia/contracts';
import { expect, it } from 'vitest';
import { exitCodeOf } from './listen-failure.ts';

it('has a code of its own for a taken port, and for nothing else that refuses the engine one', () => {
  const failure = (code: string) => Object.assign(new Error(code), { code });

  expect(exitCodeOf(failure('EADDRINUSE'))).toBe(PORT_TAKEN_EXIT_CODE);
  expect(exitCodeOf(failure('EACCES'))).toBe(1);
  expect(exitCodeOf(new Error('else'))).toBe(1);
});
