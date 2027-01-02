import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { runSerializableWithRetry } from './hr-serializable-retry.js';

const p2034 = () =>
  new Prisma.PrismaClientKnownRequestError('write conflict', {
    code: 'P2034',
    clientVersion: '7.0.0',
  });

describe('runSerializableWithRetry', () => {
  it('returns the result without retry on success', async () => {
    const run = vi.fn().mockResolvedValue('ok');
    await expect(runSerializableWithRetry(run)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('retries P2034 and returns the later result', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(p2034())
      .mockRejectedValueOnce(p2034())
      .mockResolvedValue('ok');
    await expect(runSerializableWithRetry(run)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('throws a 409 after the last failed attempt', async () => {
    const run = vi.fn().mockRejectedValue(p2034());
    await expect(runSerializableWithRetry(run)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('respects a custom maxAttempts', async () => {
    const run = vi.fn().mockRejectedValue(p2034());
    await expect(runSerializableWithRetry(run, 2)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([new ConflictException('x'), new NotFoundException('y')])(
    'rethrows non-retryable %o immediately',
    async (error) => {
      const run = vi.fn().mockRejectedValue(error);
      await expect(runSerializableWithRetry(run)).rejects.toBe(error);
      expect(run).toHaveBeenCalledTimes(1);
    },
  );
});
