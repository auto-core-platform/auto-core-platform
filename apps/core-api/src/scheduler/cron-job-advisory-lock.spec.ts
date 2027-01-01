import { jest } from '@jest/globals';
import type { Pool, PoolClient } from 'pg';
import {
  CORE_API_CRON_ADVISORY_LOCK_CLASS,
  cronJobAdvisoryLockKeys,
} from './cron-job-advisory-lock-key.js';
import { CORE_API_CRON_JOB_NAMES } from './core-api-cron-job-names.js';

const mockGetCronJobLockPool = jest.fn<() => Pool>();

jest.unstable_mockModule('./cron-job-lock-pool.js', () => ({
  getCronJobLockPool: mockGetCronJobLockPool,
}));

const { waitForRunningCronJobs, withCronJobLock } =
  await import('./cron-job-advisory-lock.js');

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

describe('cronJobAdvisoryLockKeys', () => {
  it('is stable for a given job name', () => {
    expect(cronJobAdvisoryLockKeys('notification-outbox-recovery')).toEqual(
      cronJobAdvisoryLockKeys('notification-outbox-recovery'),
    );
    expect(cronJobAdvisoryLockKeys('hr-shift-close')).not.toEqual(
      cronJobAdvisoryLockKeys('mechanic-shift-close'),
    );
  });

  it('covers every documented core-api cron name with unique int4 keys', () => {
    const keys = new Set<string>();
    for (const name of CORE_API_CRON_JOB_NAMES) {
      const [key1, key2] = cronJobAdvisoryLockKeys(name);
      expect(key1).toBe(CORE_API_CRON_ADVISORY_LOCK_CLASS);
      expect(key2).toBeGreaterThanOrEqual(INT32_MIN);
      expect(key2).toBeLessThanOrEqual(INT32_MAX);
      const encoded = `${key1}:${key2}`;
      expect(keys.has(encoded)).toBe(false);
      keys.add(encoded);
    }
    expect(CORE_API_CRON_JOB_NAMES).toHaveLength(31);
  });
});

function mockLockPool() {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('pg_try_advisory_lock')) {
      return { rows: [{ acquired: true }] };
    }
    if (sql.includes('pg_advisory_unlock')) {
      return { rows: [{ released: true }] };
    }
    return { rows: [] };
  });
  const client = { query, release: jest.fn() } as unknown as PoolClient;
  const connect = jest
    .fn<() => Promise<PoolClient>>()
    .mockResolvedValue(client);
  const pool = { connect } as unknown as Pool;

  mockGetCronJobLockPool.mockReturnValue(pool);

  return { pool, connect, client, query };
}

describe('withCronJobLock in-process guard', () => {
  beforeEach(() => {
    mockGetCronJobLockPool.mockReset();
  });

  it('skips a nested call for the same job name without taking a second lock', async () => {
    const { connect } = mockLockPool();

    let nestedRan = false;
    const ran = await withCronJobLock('nested-guard-test', async () => {
      const nested = await withCronJobLock('nested-guard-test', async () => {
        nestedRan = true;
      });
      expect(nested).toBe(false);
    });

    expect(ran).toBe(true);
    expect(nestedRan).toBe(false);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('lets the shutdown wait for a running job, also when the job fails (AUT-4950)', async () => {
    mockLockPool();
    let failJob!: (error: Error) => void;
    const job = withCronJobLock(
      'shutdown-test',
      () =>
        new Promise((_, reject) => {
          failJob = reject;
        }),
    );
    job.catch(() => undefined);
    let waited = false;
    const waiting = waitForRunningCronJobs().then(() => {
      waited = true;
    });

    await new Promise(setImmediate);
    expect(waited).toBe(false);
    failJob(new Error('failed'));

    await expect(job).rejects.toThrow('failed');
    await waiting;
    await waitForRunningCronJobs();
  });

  it('allows only one concurrent connect for the same job name', async () => {
    const { connect } = mockLockPool();
    let releaseConnect!: () => void;
    const connectGate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });

    connect.mockImplementationOnce(async () => {
      await connectGate;
      return {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('pg_try_advisory_lock')) {
            return { rows: [{ acquired: true }] };
          }
          if (sql.includes('pg_advisory_unlock')) {
            return { rows: [{ released: true }] };
          }
          return { rows: [] };
        }),
        release: jest.fn(),
      } as unknown as PoolClient;
    });

    const work = jest.fn(async () => {});
    const first = withCronJobLock('concurrent-guard-test', work);
    const second = withCronJobLock('concurrent-guard-test', work);

    await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(1);

    releaseConnect();
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('runs a retried invocation again once the first has released the lock', async () => {
    mockLockPool();
    let runs = 0;
    const work = async () => {
      runs += 1;
    };

    expect(await withCronJobLock('retry-guard-test', work)).toBe(true);
    expect(await withCronJobLock('retry-guard-test', work)).toBe(true);
    expect(runs).toBe(2);
  });

  it('skips the run when another instance holds the advisory lock', async () => {
    const { query } = mockLockPool();
    query.mockImplementation(async (sql: string) =>
      sql.includes('pg_try_advisory_lock')
        ? { rows: [{ acquired: false }] }
        : { rows: [] },
    );
    const work = jest.fn(async () => {});

    expect(await withCronJobLock('held-elsewhere-test', work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('clears the in-process reservation when getCronJobLockPool throws', async () => {
    const { connect, pool } = mockLockPool();
    mockGetCronJobLockPool
      .mockImplementationOnce(() => {
        throw new Error('DATABASE_URL is required');
      })
      .mockReturnValue(pool);

    await expect(
      withCronJobLock('pool-throw-test', async () => {}),
    ).rejects.toThrow('DATABASE_URL is required');

    await withCronJobLock('pool-throw-test', async () => {});
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('skips the job when the lock pool cannot connect in in-process mode', async () => {
    const previousMode = process.env.SCHEDULER_MODE;
    process.env.SCHEDULER_MODE = 'in-process';
    const warn = jest.fn();
    const connect = jest
      .fn<() => Promise<PoolClient>>()
      .mockRejectedValue(new Error('connect timed out'));
    mockGetCronJobLockPool.mockReturnValue({ connect } as unknown as Pool);

    const ran = await withCronJobLock(
      'connect-fail-test',
      async () => {
        throw new Error('body should not run');
      },
      { log: jest.fn(), warn },
    );

    expect(ran).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'Cron job "connect-fail-test": could not connect for advisory lock.',
    );
    process.env.SCHEDULER_MODE = previousMode;
  });

  it('throws when the lock pool cannot connect in http scheduler mode', async () => {
    const previousMode = process.env.SCHEDULER_MODE;
    process.env.SCHEDULER_MODE = 'http';
    const connect = jest
      .fn<() => Promise<PoolClient>>()
      .mockRejectedValue(new Error('connect timed out'));
    mockGetCronJobLockPool.mockReturnValue({ connect } as unknown as Pool);

    await expect(
      withCronJobLock('connect-fail-http-test', async () => {}),
    ).rejects.toMatchObject({ status: 503 });

    process.env.SCHEDULER_MODE = previousMode;
  });

  it('allows seven different jobs to connect concurrently', async () => {
    const activeClients: PoolClient[] = [];
    const connect = jest.fn(async () => {
      const query = jest.fn(async (sql: string) => {
        if (sql.includes('pg_try_advisory_lock')) {
          return { rows: [{ acquired: true }] };
        }
        if (sql.includes('pg_advisory_unlock')) {
          return { rows: [{ released: true }] };
        }
        return { rows: [] };
      });
      const client = {
        query,
        release: jest.fn(),
      } as unknown as PoolClient;
      activeClients.push(client);
      return client;
    });
    mockGetCronJobLockPool.mockReturnValue({ connect } as unknown as Pool);

    const jobs = Array.from({ length: 7 }, (_, index) =>
      withCronJobLock(`parallel-job-${index}`, async () => {}),
    );
    await Promise.all(jobs);

    expect(connect).toHaveBeenCalledTimes(7);
    expect(activeClients).toHaveLength(7);
  });

  it('releases the client and clears the reservation when pg_advisory_unlock throws', async () => {
    const release = jest.fn();
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) {
        return { rows: [{ acquired: true }] };
      }
      if (sql.includes('pg_advisory_unlock')) {
        throw new Error('unlock failed');
      }
      return { rows: [] };
    });
    const client = { query, release } as unknown as PoolClient;
    const connect = jest
      .fn<() => Promise<PoolClient>>()
      .mockResolvedValue(client);
    mockGetCronJobLockPool.mockReturnValue({ connect } as unknown as Pool);

    await withCronJobLock('unlock-throw-test', async () => {});

    expect(release).toHaveBeenCalledWith(expect.any(Error));

    await withCronJobLock('unlock-throw-test', async () => {});
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
