import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { runWithTransactionRetry } from './run-with-transaction-retry.js';

/** A deadlock as a raw query reports it. */
const deadlock = () =>
  new Prisma.PrismaClientKnownRequestError('deadlock detected', {
    code: 'P2010',
    clientVersion: '7.0.0',
    meta: { driverAdapterError: { cause: { originalCode: '40P01' } } },
  });

const onExhausted = () => new ConflictException({ code: 'BUSY' });

describe('runWithTransactionRetry (AUT-4530)', () => {
  it('returns the result after two deadlocks', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(deadlock())
      .mockRejectedValueOnce(deadlock())
      .mockResolvedValue('ok');

    await expect(runWithTransactionRetry(run, { onExhausted })).resolves.toBe(
      'ok',
    );
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('answers with the error of the caller after three deadlocks', async () => {
    const run = vi.fn().mockRejectedValue(deadlock());

    await expect(
      runWithTransactionRetry(run, { onExhausted }),
    ).rejects.toMatchObject({ response: { code: 'BUSY' } });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('starts no new attempt after the time limit of the caller (AUT-4541)', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const failAfter = (ms: number) =>
      vi.fn().mockImplementation(async () => {
        now += ms;
        throw deadlock();
      });
    try {
      const slow = failAfter(1_001);
      await expect(
        runWithTransactionRetry(slow, {
          onExhausted,
          lastAttemptStartMs: 1_000,
        }),
      ).rejects.toMatchObject({ response: { code: 'BUSY' } });
      expect(slow).toHaveBeenCalledTimes(1);

      const unlimited = failAfter(1_001);
      await expect(
        runWithTransactionRetry(unlimited, { onExhausted }),
      ).rejects.toMatchObject({ response: { code: 'BUSY' } });
      expect(unlimited).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not repeat another error', async () => {
    const error = new NotFoundException('x');
    const run = vi.fn().mockRejectedValue(error);

    await expect(runWithTransactionRetry(run, { onExhausted })).rejects.toBe(
      error,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
});
