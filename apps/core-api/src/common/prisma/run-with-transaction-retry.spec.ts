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
    const run = jest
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
    const run = jest.fn().mockRejectedValue(deadlock());

    await expect(
      runWithTransactionRetry(run, { onExhausted }),
    ).rejects.toMatchObject({ response: { code: 'BUSY' } });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not repeat another error', async () => {
    const error = new NotFoundException('x');
    const run = jest.fn().mockRejectedValue(error);

    await expect(runWithTransactionRetry(run, { onExhausted })).rejects.toBe(
      error,
    );
    expect(run).toHaveBeenCalledTimes(1);
  });
});
