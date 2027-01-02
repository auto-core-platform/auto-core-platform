import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WARMUP_CONNECTIONS,
  WARMUP_MODEL,
  warmUpPrisma,
} from './prisma-warmup.js';
import { GLOBAL_MODELS } from './tenant-isolation.extension.js';

function createClient(failOn?: 'raw' | 'tx' | 'hang') {
  const txFindFirst = vi.fn().mockResolvedValue(null);
  const poolFindFirst = vi.fn(() => {
    if (failOn === 'raw') return Promise.reject(new Error('connection refused'));
    if (failOn === 'hang') return new Promise(() => undefined);
    return Promise.resolve(null);
  });
  const client = {
    tenant: { findFirst: poolFindFirst },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      if (failOn === 'tx') throw new Error('tx timeout');
      return fn({ tenant: { findFirst: txFindFirst } });
    }),
  };
  return { client, poolFindFirst, txFindFirst };
}

describe('warmUpPrisma', () => {
  const logger = { log: vi.fn(), warn: vi.fn() };
  beforeEach(() => vi.clearAllMocks());

  it('queries a global model the tenant-isolation extension passes through without tenant context', () => {
    expect(GLOBAL_MODELS.has(WARMUP_MODEL)).toBe(true);
  });

  it('opens several connections and runs a warm transaction', async () => {
    const { client, poolFindFirst, txFindFirst } = createClient();
    await warmUpPrisma(client as never, logger);
    expect(poolFindFirst).toHaveBeenCalledTimes(WARMUP_CONNECTIONS);
    expect(poolFindFirst).toHaveBeenCalledWith({ select: { id: true } });
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(txFindFirst).toHaveBeenCalledWith({ select: { id: true } });
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringMatching(/^Prisma warm-up finished in \d+ ms\.$/),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['raw', 'connection refused'],
    ['tx', 'tx timeout'],
    ['hang', 'timed out after 20 ms'],
  ] as const)(
    'logs and does not throw when the %s step fails',
    async (failOn, reason) => {
      const { client } = createClient(failOn);
      await expect(
        warmUpPrisma(client as never, logger, 20),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`warm-up failed`),
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(reason));
      expect(logger.log).not.toHaveBeenCalled();
    },
  );
});
