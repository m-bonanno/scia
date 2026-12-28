import { crashedLine, startFailedLine } from './logger.ts';
import { main } from './main.ts';

// A promise nobody caught comes here too.
process.on('uncaughtException', (error) => {
  console.error(crashedLine(error));
  process.exit(1);
});

main().catch((error: unknown) => {
  console.error(startFailedLine(error));
  process.exit(1);
});
