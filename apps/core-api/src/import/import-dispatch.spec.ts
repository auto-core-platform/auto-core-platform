import { describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import {
  enqueueOrRunImportWorker,
  settleInlineImportWorkers,
  stopInlineImportWorkers,
} from './import-dispatch.js';

function scheduleInline(runInline: () => Promise<void>, delaySeconds = 2) {
  return enqueueOrRunImportWorker({
    tenantId: 'tenant-1',
    jobId: 'job-1',
    phase: 'apply',
    cloudTasks: {
      isEnabled: () => false,
      enqueueImportWorker: async () => undefined,
    },
    targetBaseUrl: undefined,
    nodeEnv: 'test',
    taskIdentity: {
      jobId: 'job-1',
      phase: 'apply',
      chunkSeq: 0,
      claimSeq: 1,
      recoverySeq: 0,
    },
    delaySeconds,
    runInline,
  });
}

describe('enqueueOrRunImportWorker', () => {
  it('runs a delayed inline retry after the delay, not on the current call', async () => {
    vi.useFakeTimers();
    const runInline = vi.fn(async () => undefined);
    const result = await scheduleInline(runInline);

    expect(result.mode).toBe('inline');
    expect(runInline).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1999);
    expect(runInline).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    expect(runInline).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('stops scheduled retries and waits for the running one', async () => {
    let finish = () => undefined as void;
    let done = false;
    const late = vi.fn(async () => undefined);
    await scheduleInline(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      done = true;
      await scheduleInline(late, 0.01);
    }, 0.001);
    await new Promise((resolve) => setTimeout(resolve, 20));

    const stopped = stopInlineImportWorkers();
    finish();
    await stopped;

    expect(done).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(late).not.toHaveBeenCalled();
  });

  it('settles after a retry that schedules another one and logs a failure', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const last = vi.fn(async () => {
      throw new Error('boom');
    });
    await scheduleInline(async () => {
      await scheduleInline(last, 0.001);
    }, 0.001);

    await settleInlineImportWorkers();

    expect(last).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      'import.inline_retry.failed cause=Error',
    );
    error.mockRestore();
  });
});
