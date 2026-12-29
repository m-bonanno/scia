import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { EngineExited } from './engine-failure.ts';
import { engineOf, type EngineProcess } from './engine-process.ts';

// Its exit is heard before the last of its output, as Electron may tell them (#273).
class FakeEngine extends EventEmitter implements EngineProcess {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  postMessage = () => undefined;
  kill = () => true;

  exitBeforeItsLastLine(code: number): void {
    this.emit('exit', code);
    setTimeout(() => {
      this.stdout.end('its last line');
      this.stderr.end();
    }, 20);
  }
}

function aStart() {
  const lines: string[] = [];
  const say = (line: string) => {
    lines.push(line);
  };
  const child = new FakeEngine();
  const started = engineOf(child, {
    log: { info: say, warn: say },
    answer: () => Promise.resolve(undefined),
  });
  return { child, started, lines };
}

describe('engineOf', () => {
  it('fails a start with the code of the exit once the last line is in the log (#793)', async () => {
    const { child, started, lines } = aStart();

    child.exitBeforeItsLastLine(98);

    await expect(started).rejects.toEqual(new EngineExited(98));
    expect(lines).toEqual(['[engine] its last line']);
  });

  it('says that a running engine ended once its last line is in the log', async () => {
    const { child, started, lines } = aStart();
    child.emit('message', { type: 'ready', port: 4321 });
    const { port, exited } = await started;

    child.exitBeforeItsLastLine(1);

    expect(port).toBe(4321);
    expect(await exited).toBe(1);
    expect(lines).toEqual(['[engine] its last line']);
  });
});
