import { WARMUP_CONNECTIONS, warmUpPrisma } from './prisma-warmup.js';

function createClient(failOn?: 'raw' | 'tx') {
  const findFirst = jest.fn().mockResolvedValue(null);
  const poolFindFirst = jest.fn(() =>
    failOn === 'raw'
      ? Promise.reject(new Error('connection refused'))
      : Promise.resolve(null),
  );
  const client = {
    workshopHoliday: { findFirst: poolFindFirst },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      if (failOn === 'tx') throw new Error('tx timeout');
      return fn({ workshopHoliday: { findFirst } });
    }),
  };
  return { client, poolFindFirst, findFirst };
}

describe('warmUpPrisma', () => {
  const logger = { log: jest.fn(), warn: jest.fn() };
  beforeEach(() => jest.clearAllMocks());

  it('opens several connections and runs a warm transaction', async () => {
    const { client, poolFindFirst, findFirst } = createClient();
    await warmUpPrisma(client as never, logger);
    expect(poolFindFirst).toHaveBeenCalledTimes(WARMUP_CONNECTIONS);
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringContaining('warm-up finished'),
    );
  });

  it.each(['raw', 'tx'] as const)(
    'logs and does not throw when the %s step fails',
    async (failOn) => {
      const { client } = createClient(failOn);
      await expect(
        warmUpPrisma(client as never, logger),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('warm-up failed'),
      );
    },
  );
});
