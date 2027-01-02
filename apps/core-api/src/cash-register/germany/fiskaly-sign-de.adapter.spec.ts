import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { inspect } from 'node:util';
import { createEnvFiskalyCredentialResolver } from '../../common/fiskaly/fiskaly-credentials.js';
import {
  createFakeSignDe,
  SIGN_DE_SECRETS,
} from './fiskaly-sign-de-fake.test-fixtures.js';
import {
  FiskalySignDeAdapter,
  TSE_SETUP_TIMEOUT_MS,
  TSE_SIGNING_TIMEOUT_MS,
} from './fiskaly-sign-de.adapter.js';
import type {
  TseAmounts,
  TseRegisterRef,
  TseSetup,
} from './german-tse.types.js';

const register: TseRegisterRef = {
  tenantId: 'tenant-a',
  secretRef: 'ref-1',
  env: 'TEST',
  tssId: 'tss-1',
  clientId: 'client-1',
};
const liveRegister: TseRegisterRef = { ...register, env: 'LIVE' };
const amounts: TseAmounts = {
  perVatRate: [{ vatRate: 'NULL', amount: '119.00' }],
  perPaymentType: [{ paymentType: 'CASH', amount: '119.00' }],
};
const TX = '/tss/tss-1/tx/tx-1';

describe('FiskalySignDeAdapter (AUT-4492)', () => {
  let fake: ReturnType<typeof createFakeSignDe>;
  let env: NodeJS.ProcessEnv;
  let adapter: FiskalySignDeAdapter;
  let keepAdminPuk: Mock;
  let setup: TseSetup;

  const resolver = vi.fn(() =>
    Promise.resolve({
      apiKey: SIGN_DE_SECRETS.apiKey,
      apiSecret: SIGN_DE_SECRETS.apiSecret,
    }),
  );

  beforeEach(() => {
    fake = createFakeSignDe();
    env = { FISKALY_SIGN_DE_ENABLED: 'true' };
    adapter = new FiskalySignDeAdapter(resolver, fake.fetchImpl, env);
    keepAdminPuk = vi.fn(() => Promise.resolve());
    setup = {
      serialNumber: 'ACP-synthetic',
      adminPin: SIGN_DE_SECRETS.adminPin,
      keepAdminPuk,
    };
  });

  afterEach(() => vi.restoreAllMocks());

  const signed = () => fake.state.signatureCounter;

  describe('setup of TSS and client', () => {
    it('creates, deploys and initializes the TSS and registers the client', async () => {
      await adapter.setUp(register, setup);

      expect(fake.requests()).toEqual([
        'GET /tss/tss-1',
        'PUT /tss/tss-1',
        'PATCH /tss/tss-1',
        'GET /tss/tss-1/client/client-1',
        'PATCH /tss/tss-1/admin',
        'POST /tss/tss-1/admin/auth',
        'PATCH /tss/tss-1',
        'PUT /tss/tss-1/client/client-1',
        'POST /tss/tss-1/admin/logout',
      ]);
      // Without a body the provider refuses the logout and the admin session stays open.
      expect(fake.calls.at(-1)?.body).toEqual({});
      expect(fake.tss.get('tss-1')?.state).toBe('INITIALIZED');
      expect(fake.clients.get('client-1')?.serial_number).toBe('ACP-synthetic');
      expect(keepAdminPuk).toHaveBeenCalledWith(SIGN_DE_SECRETS.adminPuk);
    });

    it('can be repeated without changing anything', async () => {
      await adapter.setUp(register, setup);
      fake.calls.length = 0;

      await adapter.setUp(register, setup);

      expect(fake.requests()).toEqual([
        'GET /tss/tss-1',
        'GET /tss/tss-1/client/client-1',
      ]);
    });

    it('goes on with the stored PUK after a lost answer', async () => {
      fake.state.loseAnswerTo = { method: 'PATCH', path: /\/tss\/tss-1$/ };
      await expect(adapter.setUp(register, setup)).rejects.toMatchObject({
        kind: 'unavailable',
      });

      await adapter.setUp(register, {
        ...setup,
        adminPuk: SIGN_DE_SECRETS.adminPuk,
      });

      expect(fake.tss.get('tss-1')?.state).toBe('INITIALIZED');
      expect(fake.clients.has('client-1')).toBe(true);
    });

    it('does not deploy a TSS whose PUK the caller could not store', async () => {
      keepAdminPuk.mockRejectedValueOnce(new Error('store failed'));
      await expect(adapter.setUp(register, setup)).rejects.toThrow(
        'store failed',
      );
      expect(fake.tss.get('tss-1')?.state).toBe('CREATED');

      // The same TSS is asked again and shows its PUK while it is CREATED.
      await adapter.setUp(register, setup);

      expect(fake.tss.size).toBe(1);
      expect(fake.tss.get('tss-1')?.state).toBe('INITIALIZED');
    });

    it('repeats the creation with the same id when its answer was lost', async () => {
      fake.state.loseAnswerTo = { method: 'PUT', path: /\/tss\/tss-1$/ };
      await expect(adapter.setUp(register, setup)).rejects.toMatchObject({
        kind: 'unavailable',
      });

      await adapter.setUp(register, setup);

      expect(fake.tss.size).toBe(1);
      expect(keepAdminPuk).toHaveBeenCalledWith(SIGN_DE_SECRETS.adminPuk);
      expect(fake.clients.has('client-1')).toBe(true);
    });

    it('asks once when the admin PIN is wrong, to keep the PIN attempts', async () => {
      await expect(
        adapter.setUp(register, { ...setup, adminPin: 'wrong' }),
      ).rejects.toMatchObject({
        kind: 'rejected',
        providerCode: 'E_ADMIN_LOGIN_FAILED',
      });

      expect(
        fake.requests().filter((call) => call.endsWith('/admin/auth')),
      ).toHaveLength(1);
      expect(fake.requests().at(-1)).toBe('POST /tss/tss-1/admin/logout');
    });

    it('refuses a setup that the provider answers from the other environment', async () => {
      fake.state.claimsEnv = 'LIVE';
      env.FISKALY_SIGN_DE_LIVE_ENABLED = 'true';

      await expect(adapter.setUp(liveRegister, setup)).rejects.toMatchObject({
        kind: 'environment_mismatch',
      });
      expect(fake.requests()).not.toContain('PATCH /tss/tss-1');
    });
  });

  describe('end of use', () => {
    beforeEach(() => adapter.setUp(register, setup));

    const pin = SIGN_DE_SECRETS.adminPin;
    /** The provider refuses a logout without a body, and the adapter hides that refusal. */
    const expectLogout = () => {
      expect(fake.requests().at(-1)).toBe('POST /tss/tss-1/admin/logout');
      // Not `toMatchObject`: there `{}` also matches a missing body.
      expect(fake.calls.at(-1)?.body).toEqual({});
    };

    it('reads serial number and certification id of the TSS', async () => {
      await expect(adapter.readUnit(register)).resolves.toEqual({
        serialNumber: 'synthetic-tss-serial',
        certificationId: 'BSI-K-TR-0000-SYNTHETIC',
      });
    });

    it('deregisters the client once, also when repeated', async () => {
      await adapter.deregisterClient(register, pin);
      expectLogout();
      fake.calls.length = 0;
      await adapter.deregisterClient(register, pin);

      expect(fake.clients.get('client-1')?.state).toBe('DEREGISTERED');
      expect(fake.requests()).toEqual(['GET /tss/tss-1/client/client-1']);
    });

    it('disables the TSS for good, also when repeated', async () => {
      await adapter.disableUnit(register, pin);
      expectLogout();
      fake.calls.length = 0;
      await adapter.disableUnit(register, pin);

      expect(fake.tss.get('tss-1')?.state).toBe('DISABLED');
      expect(fake.requests()).toEqual(['GET /tss/tss-1']);
    });

    it('has nothing to end for a client or TSS the provider never saw', async () => {
      const unknown = { ...register, tssId: 'tss-9', clientId: 'client-9' };

      await adapter.deregisterClient(unknown, pin);
      await adapter.disableUnit(unknown, pin);

      expect(fake.tss.has('tss-9')).toBe(false);
    });

    it('logs out after a refused change', async () => {
      fake.calls.length = 0;
      await expect(
        adapter.disableUnit(register, 'wrong'),
      ).rejects.toMatchObject({ kind: 'rejected', step: 'disableUnit' });

      expectLogout();
    });
  });

  describe('transactions', () => {
    it('starts with revision 1 under the id the caller stored', async () => {
      const started = await adapter.startTransaction(register, 'tx-1');

      expect(fake.calls.at(-1)).toMatchObject({
        method: 'PUT',
        path: `${TX}?tx_revision=1`,
        body: { state: 'ACTIVE', client_id: 'client-1' },
      });
      expect(fake.calls.at(-1)?.body).not.toHaveProperty('schema');
      expect(started).toMatchObject({ id: 'tx-1', state: 'ACTIVE' });
    });

    it('finishes with revision 2 and the amounts', async () => {
      await adapter.startTransaction(register, 'tx-1');

      const finished = await adapter.finishTransaction(
        register,
        'tx-1',
        amounts,
      );

      expect(fake.calls.at(-1)).toMatchObject({
        path: `${TX}?tx_revision=2`,
        body: {
          state: 'FINISHED',
          schema: {
            standard_v1: {
              receipt: {
                receipt_type: 'RECEIPT',
                amounts_per_vat_rate: [{ vat_rate: 'NULL', amount: '119.00' }],
                amounts_per_payment_type: [
                  { payment_type: 'CASH', amount: '119.00' },
                ],
              },
            },
          },
        },
      });
      expect(finished).toMatchObject({
        state: 'FINISHED',
        env: 'TEST',
        signature: { counter: '2' },
        qrCodeData: 'V0;synthetic',
        tssSerialNumber: 'synthetic-tss-serial',
        timestampFormat: 'unixTime',
      });
      expect(finished.endedAt).toBeInstanceOf(Date);
      // The answers to the two PUTs are enough, nothing is read again.
      expect(fake.requests()).toEqual([
        `PUT ${TX}?tx_revision=1`,
        `PUT ${TX}?tx_revision=2`,
      ]);
    });

    it('cancels with revision 2', async () => {
      await adapter.startTransaction(register, 'tx-1');

      const cancelled = await adapter.cancelTransaction(register, 'tx-1');

      expect(cancelled.state).toBe('CANCELLED');
      expect(fake.calls.at(-1)).toMatchObject({
        path: `${TX}?tx_revision=2`,
        body: {
          state: 'CANCELLED',
          schema: {
            standard_v1: {
              receipt: {
                receipt_type: 'ABORT',
                amounts_per_vat_rate: [],
                amounts_per_payment_type: [],
              },
            },
          },
        },
      });
    });

    it('case 7: the same request sent twice makes one signature', async () => {
      await adapter.startTransaction(register, 'tx-1');
      const first = await adapter.finishTransaction(register, 'tx-1', amounts);

      const second = await adapter.finishTransaction(register, 'tx-1', amounts);

      expect(second.signature).toEqual(first.signature);
      expect(signed()).toBe(2);
      expect(fake.transactions.size).toBe(1);
    });

    it('case 7: reads the transaction when the provider refuses the repeated revision', async () => {
      await adapter.startTransaction(register, 'tx-1');
      const first = await adapter.finishTransaction(register, 'tx-1', amounts);
      fake.state.refuse = {
        method: 'PUT',
        path: /tx-1$/,
        status: 409,
        body: { code: 'E_TX_UPSERT' },
      };

      const second = await adapter.finishTransaction(register, 'tx-1', amounts);

      expect(second.signature).toEqual(first.signature);
      expect(signed()).toBe(2);
    });

    it('case 8: reads by id after a lost finish answer, with no second signature', async () => {
      await adapter.startTransaction(register, 'tx-1');
      fake.state.loseAnswerTo = { method: 'PUT', path: /tx-1$/ };

      const finished = await adapter.finishTransaction(
        register,
        'tx-1',
        amounts,
      );

      expect(finished.state).toBe('FINISHED');
      expect(fake.requests().slice(-2)).toEqual([
        `PUT ${TX}?tx_revision=2`,
        `GET ${TX}`,
      ]);
      expect(signed()).toBe(2);
    });

    it('reports the failure when the read shows the finish did not arrive', async () => {
      await adapter.startTransaction(register, 'tx-1');
      fake.state.refuse = {
        method: 'PUT',
        path: /tx-1$/,
        status: 503,
        body: { code: 'E_TSS_LOCKED' },
      };

      await expect(
        adapter.finishTransaction(register, 'tx-1', amounts),
      ).rejects.toMatchObject({
        kind: 'unavailable',
        status: 503,
        providerCode: 'E_TSS_LOCKED',
      });
      expect(signed()).toBe(1);
    });

    it('does not read after a plain refusal', async () => {
      fake.state.refuse = {
        method: 'PUT',
        path: /tx-1$/,
        status: 400,
        body: { code: 'E_CLIENT_NOT_FOUND' },
      };

      await expect(
        adapter.startTransaction(register, 'tx-1'),
      ).rejects.toMatchObject({ kind: 'rejected', status: 400 });
      expect(fake.requests()).toEqual([`PUT ${TX}?tx_revision=1`]);
    });

    it('returns null for a transaction the provider does not know', async () => {
      await expect(
        adapter.readTransaction(register, 'tx-1'),
      ).resolves.toBeNull();
    });

    it('case 16: refuses a start answered from the test environment for a live register', async () => {
      env.FISKALY_SIGN_DE_LIVE_ENABLED = 'true';
      // The key is a LIVE key, but the answer comes from the test environment.
      fake.state.claimsEnv = 'LIVE';

      await expect(
        adapter.startTransaction(liveRegister, 'tx-1'),
      ).rejects.toMatchObject({
        kind: 'environment_mismatch',
        step: 'startTransaction',
      });
    });

    it('sends nothing with a key of the other environment', async () => {
      fake.state.claimsEnv = 'LIVE';

      await expect(
        adapter.startTransaction(register, 'tx-1'),
      ).rejects.toMatchObject({ kind: 'environment_mismatch' });
      expect(fake.requests()).toEqual([]);
    });
  });

  describe('switches', () => {
    it('sends nothing while SIGN DE is switched off', async () => {
      delete env.FISKALY_SIGN_DE_ENABLED;

      await expect(
        adapter.startTransaction(register, 'tx-1'),
      ).rejects.toMatchObject({ kind: 'not_configured' });
      expect(fake.calls).toEqual([]);
    });

    it('sends nothing for a live register without the live switch', async () => {
      await expect(
        adapter.startTransaction(liveRegister, 'tx-1'),
      ).rejects.toMatchObject({ kind: 'not_configured' });
      expect(fake.calls).toEqual([]);
    });

    it('resolves the keys on the server from the secret ref of the tenant', async () => {
      const entry = {
        tenantId: 'tenant-a',
        apiKey: 'from-secret',
        apiSecret: 'secret',
      };
      const fromSecret = new FiskalySignDeAdapter(
        createEnvFiskalyCredentialResolver({
          FISKALY_CREDENTIALS_JSON: JSON.stringify({ 'ref-1': entry }),
        }),
        fake.fetchImpl,
        env,
      );
      const otherTenant = { ...register, tenantId: 'tenant-b' };

      await expect(
        fromSecret.startTransaction(otherTenant, 'tx-1'),
      ).rejects.toMatchObject({ kind: 'not_configured' });
      expect(fake.calls).toEqual([]);

      await fromSecret.startTransaction(register, 'tx-1');
      expect(fake.calls[0]?.body).toMatchObject({ api_key: 'from-secret' });
    });
  });

  describe('time limits', () => {
    const limits = () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      return () => timeout.mock.calls.map(([ms]) => ms);
    };

    it('gives a signing call, including its login, at most 5 seconds', async () => {
      const used = limits();

      await adapter.startTransaction(register, 'tx-1');

      expect(TSE_SIGNING_TIMEOUT_MS).toBe(5_000);
      expect(used()).toHaveLength(2);
      for (const ms of used()) {
        expect(ms).toBeGreaterThan(4_000);
        expect(ms).toBeLessThanOrEqual(5_000);
      }
    });

    it('gives every call of the TSS setup about 30 seconds', async () => {
      const used = limits();

      await adapter.setUp(register, setup);

      expect(TSE_SETUP_TIMEOUT_MS).toBe(30_000);
      for (const ms of used()) {
        expect(ms).toBeGreaterThan(29_000);
        expect(ms).toBeLessThanOrEqual(30_000);
      }
    });
  });

  describe('token', () => {
    const logins = () =>
      fake.calls
        .filter((call) => call.path === '/auth')
        .map((call) => call.body);

    it('logs in once for several requests', async () => {
      await adapter.startTransaction(register, 'tx-1');
      await adapter.finishTransaction(register, 'tx-1', amounts);
      await adapter.readTransaction(register, 'tx-1');

      expect(logins()).toHaveLength(1);
      expect(
        new Set(fake.calls.slice(1).map((c) => c.authorization)).size,
      ).toBe(1);
    });

    it('renews an expired token with the refresh token', async () => {
      fake.state.tokenLifetime = 30;

      await adapter.startTransaction(register, 'tx-1');
      await adapter.readTransaction(register, 'tx-1');

      expect(logins()).toEqual([
        {
          api_key: SIGN_DE_SECRETS.apiKey,
          api_secret: SIGN_DE_SECRETS.apiSecret,
        },
        { refresh_token: SIGN_DE_SECRETS.refreshToken },
      ]);
    });
  });

  describe('TSE export', () => {
    it('requests an export for a period and fetches the file when completed', async () => {
      await adapter.requestExport(register, 'export-1', {
        from: new Date(1_000_000),
        to: new Date(2_000_000),
      });
      expect(fake.calls.at(-1)?.path).toBe(
        '/tss/tss-1/export/export-1?start_date=1000&end_date=2000',
      );
      await expect(
        adapter.fetchExport(register, 'export-1'),
      ).resolves.toMatchObject({ state: 'PENDING', file: null });

      fake.completeExport('export-1');
      const done = await adapter.fetchExport(register, 'export-1');

      expect(done.state).toBe('COMPLETED');
      expect(done.file?.toString()).toBe('TAR');
    });

    it('reports an export the provider does not know', async () => {
      await expect(
        adapter.fetchExport(register, 'unknown'),
      ).rejects.toMatchObject({ kind: 'rejected', status: 404 });
    });

    it('reports a lost file download as unavailable', async () => {
      await adapter.requestExport(register, 'export-1');
      fake.completeExport('export-1');
      fake.state.loseAnswerTo = { method: 'GET', path: /\/file$/ };

      await expect(
        adapter.fetchExport(register, 'export-1'),
      ).rejects.toMatchObject({ kind: 'unavailable' });
    });
  });

  describe('secrets', () => {
    const logged: unknown[] = [];

    beforeEach(() => {
      logged.length = 0;
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation((...args) => {
          logged.push(args);
        });
      }
      for (const stream of [process.stdout, process.stderr]) {
        vi.spyOn(stream, 'write').mockImplementation((chunk) => {
          logged.push(String(chunk));
          return true;
        });
      }
    });

    const expectNoSecret = (value: unknown) => {
      const seen = `${inspect(value, { depth: 10, showHidden: true })}${JSON.stringify(value)}`;
      for (const secret of Object.values(SIGN_DE_SECRETS)) {
        expect(seen).not.toContain(secret);
      }
    };

    const echo = JSON.stringify(SIGN_DE_SECRETS);
    const failures: [string, () => Promise<unknown>][] = [
      [
        'a refusal that repeats the secrets',
        () => {
          fake.state.refuse = {
            method: 'PUT',
            path: /tx-1$/,
            status: 400,
            body: { code: echo, message: echo },
          };
          return adapter.startTransaction(register, 'tx-1');
        },
      ],
      [
        'a transport error that repeats the request',
        () => {
          const broken = new FiskalySignDeAdapter(
            resolver,
            () => Promise.reject(new Error(echo)),
            env,
          );
          return broken.startTransaction(register, 'tx-1');
        },
      ],
      [
        'a wrong PUK',
        () => {
          fake.tss.set('tss-1', { _env: 'TEST', state: 'CREATED' });
          return adapter.setUp(register, { ...setup, adminPuk: 'wrong' });
        },
      ],
      [
        'a wrong PIN',
        () => adapter.setUp(register, { ...setup, adminPin: 'wrong' }),
      ],
    ];

    it.each(failures)(
      'keeps them out of the error of %s',
      async (_name, run) => {
        const error = await run().then(
          () => null,
          (thrown: Error) => thrown,
        );

        expect(error).toBeInstanceOf(Error);
        expectNoSecret([error, error?.message, error?.stack]);
        expectNoSecret(logged);
      },
    );

    it('keeps them out of every result and log', async () => {
      const results = [
        await adapter.setUp(register, setup),
        await adapter.startTransaction(register, 'tx-1'),
        await adapter.finishTransaction(register, 'tx-1', amounts),
        await adapter.readTransaction(register, 'tx-1'),
      ];

      expectNoSecret(results);
      expectNoSecret(logged);
    });
  });
});
