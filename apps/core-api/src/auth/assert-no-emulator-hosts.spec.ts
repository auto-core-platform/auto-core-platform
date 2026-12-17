import { assertNoEmulatorHostsInProduction } from './assert-no-emulator-hosts.js';

describe('assertNoEmulatorHostsInProduction', () => {
  it('aborts in production when FIREBASE_AUTH_EMULATOR_HOST is set', () => {
    expect(() =>
      assertNoEmulatorHostsInProduction({
        NODE_ENV: 'production',
        FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
      }),
    ).toThrow(/FIREBASE_AUTH_EMULATOR_HOST/);
  });

  it('aborts in production when another *_EMULATOR_HOST is set', () => {
    expect(() =>
      assertNoEmulatorHostsInProduction({
        NODE_ENV: 'production',
        FIRESTORE_EMULATOR_HOST: 'localhost:8080',
      }),
    ).toThrow(/FIRESTORE_EMULATOR_HOST/);
  });

  it('starts normally in production without an emulator host', () => {
    expect(() =>
      assertNoEmulatorHostsInProduction({
        NODE_ENV: 'production',
        FIREBASE_AUTH_EMULATOR_HOST: '  ',
        GCP_CREDENTIALS: '{"private_key":"secret"}',
      }),
    ).not.toThrow();
  });

  it.each(['development', 'test', undefined])(
    'does not block local development (NODE_ENV=%s)',
    (nodeEnv) => {
      expect(() =>
        assertNoEmulatorHostsInProduction({
          NODE_ENV: nodeEnv,
          FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
        }),
      ).not.toThrow();
    },
  );

  it('never leaks values or secrets in the message', () => {
    let message = '';
    try {
      assertNoEmulatorHostsInProduction({
        NODE_ENV: 'production',
        FIREBASE_AUTH_EMULATOR_HOST: 'secret-host:9099',
        GCP_CREDENTIALS: 'super-secret-key',
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('FIREBASE_AUTH_EMULATOR_HOST');
    expect(message).not.toContain('secret-host');
    expect(message).not.toContain('super-secret-key');
  });
});
