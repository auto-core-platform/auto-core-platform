import { afterEach, describe, expect, it, vi } from 'vitest';
import { RksvMode } from '@prisma/client';
import {
  assertRegisterTakesPayments,
  registerBlocker,
} from './settlement-register-gate.js';

type Register = { state: string; env: 'TEST' | 'LIVE' };

function db(options: {
  registers?: Register[];
  bound?: 'TEST' | 'LIVE';
  testTenant?: boolean;
}) {
  return {
    cashRegister: {
      findMany: vi.fn().mockResolvedValue(options.registers ?? []),
    },
    fiscalRegister: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.bound ? { env: options.bound } : null),
    },
    tenant: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ is_test_tenant: options.testTenant ?? false }),
    },
  } as never;
}

const params = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  mode: RksvMode.REQUIRED_ACP_RKSV,
};

describe('registerBlocker (AUT-4498)', () => {
  const nodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
  });

  it('says nothing for another fiscal mode and reads nothing', async () => {
    await expect(
      registerBlocker({} as never, {
        ...params,
        mode: RksvMode.REQUIRED_EXTERNAL_KASSE,
      }),
    ).resolves.toBeNull();
  });

  it('A9: blocks while the only register of the site is PENDING_SETUP', async () => {
    const registers = [{ state: 'PENDING_SETUP', env: 'TEST' as const }];
    await expect(registerBlocker(db({ registers }), params)).resolves.toBe(
      'ACP_REGISTER_NOT_READY',
    );
  });

  it('A8: takes payments while the only register of the site is in OUTAGE', async () => {
    const registers = [{ state: 'OUTAGE', env: 'TEST' as const }];
    await expect(
      registerBlocker(db({ registers }), params),
    ).resolves.toBeNull();
  });

  it('A15: refuses a test register in OUTAGE in a production tenant', async () => {
    process.env.NODE_ENV = 'production';
    const registers = [{ state: 'OUTAGE', env: 'TEST' as const }];
    await expect(registerBlocker(db({ registers }), params)).resolves.toBe(
      'ACP_TEST_REGISTER',
    );
  });

  it.each([
    [
      'an active test register',
      { registers: [{ state: 'ACTIVE', env: 'TEST' as const }] },
    ],
    ['a bound test register', { bound: 'TEST' as const }],
    [
      'a bound test register beside an active live register',
      {
        registers: [{ state: 'ACTIVE', env: 'LIVE' as const }],
        bound: 'TEST' as const,
      },
    ],
  ])('A15: refuses %s in a production tenant', async (_name, options) => {
    process.env.NODE_ENV = 'production';

    await expect(
      assertRegisterTakesPayments(db(options), params),
    ).rejects.toMatchObject({
      response: { code: 'FISCAL_REGISTER_NOT_LIVE' },
    });
  });

  it.each([
    [
      'a test tenant in production',
      'production',
      { bound: 'TEST' as const, testTenant: true },
    ],
    [
      'a live register in production',
      'production',
      { registers: [{ state: 'ACTIVE', env: 'LIVE' as const }] },
    ],
    [
      'a bound live register beside an active test register',
      'production',
      {
        registers: [{ state: 'ACTIVE', env: 'TEST' as const }],
        bound: 'LIVE' as const,
      },
    ],
    ['a test register outside production', 'test', { bound: 'TEST' as const }],
    ['a site without any register', 'production', {}],
  ])('allows %s', async (_name, env, options) => {
    process.env.NODE_ENV = env;

    await expect(
      assertRegisterTakesPayments(db(options), params),
    ).resolves.toBeUndefined();
  });
});
