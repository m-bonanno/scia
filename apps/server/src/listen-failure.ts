import { PORT_TAKEN_EXIT_CODE } from '@scia/contracts';

// Main tells the person of a taken port by this code alone.
export function exitCodeOf(failure: NodeJS.ErrnoException): number {
  return failure.code === 'EADDRINUSE' ? PORT_TAKEN_EXIT_CODE : 1;
}
