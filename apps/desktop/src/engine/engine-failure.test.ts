import { describe, expect, it } from 'vitest';
import { PORT_TAKEN_EXIT_CODE } from '@scia/contracts';
import {
  EngineExited,
  EngineFailure,
  engineFailureNotice,
  failureOfRestarts,
  failureOfStart,
} from './engine-failure.ts';

const details = { port: 47821, logPath: 'C:\\Scia\\logs\\main.log' };

describe('engineFailureNotice', () => {
  it('says that the port is taken as a fact, with its remedy', () => {
    expect(engineFailureNotice(EngineFailure.PortTaken, details)).toEqual({
      title: 'Scia cannot run',
      body: 'Another program is using port 47821, which Scia needs. Close that program and open Scia again.\n\nTechnical details: C:\\Scia\\logs\\main.log',
    });
  });

  it('blames no program for an engine that did not start for another reason', () => {
    const notice = engineFailureNotice(EngineFailure.NeverStarted, details);

    expect(notice).toEqual({
      title: 'Scia cannot start',
      body: 'Scia’s engine did not start. Open Scia again.\n\nIf it happens again, report it at github.com/m-bonanno/scia/issues, with this file: C:\\Scia\\logs\\main.log',
    });
  });

  it('does not blame the network for an engine that started and keeps stopping', () => {
    const notice = engineFailureNotice(EngineFailure.KeepsStopping, details);

    expect(notice).toEqual({
      title: 'Scia has to close',
      body: 'Scia’s engine keeps stopping. Open Scia again: your downloads go on.\n\nIf it happens again, report it at github.com/m-bonanno/scia/issues, with this file: C:\\Scia\\logs\\main.log',
    });
    expect(notice.body).not.toMatch(/\bport\b|network/);
  });
});

describe('failureOfRestarts', () => {
  it('names a port taken since, and no cause for anything else', () => {
    expect(failureOfRestarts(new EngineExited(PORT_TAKEN_EXIT_CODE))).toBe(EngineFailure.PortTaken);
    expect(failureOfRestarts(new EngineExited(1))).toBe(EngineFailure.KeepsStopping);
    expect(failureOfRestarts(undefined)).toBe(EngineFailure.KeepsStopping);
  });
});

describe('failureOfStart', () => {
  it('knows a taken port by the code the engine ends with, and nothing else by it', () => {
    expect(failureOfStart(new EngineExited(PORT_TAKEN_EXIT_CODE))).toBe(EngineFailure.PortTaken);
    expect(failureOfStart(new EngineExited(1))).toBe(EngineFailure.NeverStarted);
    expect(failureOfStart(new Error('The engine was not ready.'))).toBe(EngineFailure.NeverStarted);
  });
});
