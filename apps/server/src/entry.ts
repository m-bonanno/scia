import { crashedLine, startFailedLine } from './logger.ts';
import { main } from './main.ts';

function crashed(error: unknown): void {
  console.error(crashedLine(error));
  process.exit(1);
}
process.on('uncaughtException', crashed);
// By its own name: in Electron's utility process a promise nobody caught is only warned of.
process.on('unhandledRejection', crashed);

main().catch((error: unknown) => {
  console.error(startFailedLine(error));
  process.exit(1);
});
