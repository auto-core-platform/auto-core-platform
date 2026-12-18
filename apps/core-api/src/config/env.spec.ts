import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOCUMENTED_ENV_KEYS, EnvValidationError, validateEnv } from './env.js';

const VALID_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
const SHORT_ENCRYPTION_KEY = Buffer.alloc(16, 9).toString('base64');

function productionEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/core',
    FIREBASE_PROJECT_ID: 'auto-core-platform',
    SECRET_ENCRYPTION_KEY: VALID_ENCRYPTION_KEY,
    CATALOG_HIT_HMAC_SECRET: 'catalog-hit-production-secret',
    BANK_RECONCILIATION_IBAN_HMAC_SECRET:
      'bank-reconciliation-iban-production-secret',
    FRONTEND_URL: 'https://app.example.com',
    CLOUD_TASKS_ENABLED: 'false',
    ...overrides,
  };
}

describe('validateEnv DEFAULT_VAT_RATE', () => {
  it.each(['abc', '20%', '-20', '100.01', 'NaN', 'Infinity'])(
    'rejects %j in every NODE_ENV including test',
    (value) => {
      for (const nodeEnv of ['test', 'development']) {
        expect(
          expectEnvError({ NODE_ENV: nodeEnv, DEFAULT_VAT_RATE: value })
            .invalid,
        ).toContain('DEFAULT_VAT_RATE');
      }
      expect(
        expectEnvError(productionEnv({ DEFAULT_VAT_RATE: value })).invalid,
      ).toContain('DEFAULT_VAT_RATE');
    },
  );

  it.each(['20', '0', '19', '7.7', '100', '0.2', '', '  '])(
    'accepts %j',
    (value) => {
      expect(() =>
        validateEnv({ NODE_ENV: 'test', DEFAULT_VAT_RATE: value }),
      ).not.toThrow();
    },
  );

  it('accepts a missing value', () => {
    expect(() => validateEnv({ NODE_ENV: 'test' })).not.toThrow();
  });
});

describe('validateEnv', () => {
  it('throws a single production error listing every missing required variable', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CLOUD_TASKS_ENABLED: 'true',
      }),
    ).toThrow(EnvValidationError);

    const validationError = expectEnvError({
      NODE_ENV: 'production',
      CLOUD_TASKS_ENABLED: 'true',
    });
    expect(validationError.missing).toEqual([
      'DATABASE_URL',
      'SECRET_ENCRYPTION_KEY',
      'CATALOG_HIT_HMAC_SECRET',
      'BANK_RECONCILIATION_IBAN_HMAC_SECRET',
      'FIREBASE_PROJECT_ID',
      'FRONTEND_URL',
      'CLOUD_TASKS_WORKER_SECRET',
    ]);
    expect(validationError.message).toContain('DATABASE_URL');
    expect(validationError.message).toContain('SECRET_ENCRYPTION_KEY');
    expect(validationError.message).toContain('FIREBASE_PROJECT_ID');
    expect(validationError.message).toContain('FRONTEND_URL');
    expect(validationError.message).toContain('CLOUD_TASKS_WORKER_SECRET');
  });

  it('treats blank production values as missing', () => {
    const validationError = expectEnvError(
      productionEnv({
        DATABASE_URL: '   ',
        FIREBASE_PROJECT_ID: '',
      }),
    );
    expect(validationError.missing).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'FIREBASE_PROJECT_ID']),
    );
  });

  it('accepts GOOGLE_CLOUD_PROJECT when FIREBASE_PROJECT_ID is unset in production', () => {
    expect(() =>
      validateEnv(
        productionEnv({
          FIREBASE_PROJECT_ID: undefined,
          GOOGLE_CLOUD_PROJECT: 'auto-core-platform',
        }),
      ),
    ).not.toThrow();
  });

  it('requires CLOUD_TASKS_WORKER_SECRET when PDF workers are enabled', () => {
    expect(() =>
      validateEnv(
        productionEnv({
          CLOUD_TASKS_ENABLED: 'true',
        }),
      ),
    ).toThrow(/CLOUD_TASKS_WORKER_SECRET/);
  });

  it('requires CLOUD_TASKS_WORKER_SECRET in production when a Cloud Tasks queue is configured', () => {
    expect(() =>
      validateEnv(
        productionEnv({
          CLOUD_TASKS_ENABLED: undefined,
          CLOUD_TASKS_LOCATION: 'europe-west3',
          CLOUD_TASKS_QUEUE: 'pdf-queue',
        }),
      ),
    ).toThrow(/CLOUD_TASKS_WORKER_SECRET/);
  });

  it('does not require CLOUD_TASKS_WORKER_SECRET in production when PDF workers are disabled', () => {
    expect(() => validateEnv(productionEnv())).not.toThrow();
  });

  it('does not require Observe credentials in production when telemetry secrets are not deployed', () => {
    const env = validateEnv(
      productionEnv({
        OBSERVE_APP_KEY: undefined,
        OBSERVE_APP_SECRET: undefined,
      }),
    );
    expect(env.OBSERVE_APP_KEY).toBeUndefined();
    expect(env.OBSERVE_APP_SECRET).toBeUndefined();
  });

  it('accepts the optional production pooler requirement flag', () => {
    expect(() =>
      validateEnv(
        productionEnv({
          DATABASE_POOLER_REQUIRED: 'true',
        }),
      ),
    ).not.toThrow();
  });

  it('defaults a blank production pooler requirement flag to disabled', () => {
    const env = validateEnv(
      productionEnv({
        DATABASE_POOLER_REQUIRED: '   ',
      }),
    );
    expect(env.DATABASE_POOLER_REQUIRED).toBeUndefined();
  });

  it('rejects invalid values for the production pooler requirement flag', () => {
    const validationError = expectEnvError(
      productionEnv({
        DATABASE_POOLER_REQUIRED: 'yes',
      }),
    );
    expect(validationError.invalid).toContain('DATABASE_POOLER_REQUIRED');
  });

  it('rejects SECRET_ENCRYPTION_KEY values that are not 32-byte base64', () => {
    const validationError = expectEnvError(
      productionEnv({
        SECRET_ENCRYPTION_KEY: SHORT_ENCRYPTION_KEY,
      }),
    );
    expect(validationError.invalid).toContain('SECRET_ENCRYPTION_KEY');
    expect(validationError.message).toMatch(/base64-encoded 32-byte key/);
  });

  it('rejects an API_KEY_PEPPER shorter than 32 bytes when it is set', () => {
    const validationError = expectEnvError(
      productionEnv({
        API_KEY_PEPPER: Buffer.alloc(16, 3).toString('base64'),
      }),
    );
    expect(validationError.invalid).toContain('API_KEY_PEPPER');
    expect(validationError.message).toMatch(
      /API_KEY_PEPPER must be a base64-encoded key/,
    );
  });

  it('treats API_KEY_PEPPER as optional and accepts a 32-byte value', () => {
    expect(() => validateEnv(productionEnv())).not.toThrow();
    expect(
      validateEnv(
        productionEnv({
          API_KEY_PEPPER: Buffer.alloc(32, 3).toString('base64'),
        }),
      ).API_KEY_PEPPER,
    ).toBe(Buffer.alloc(32, 3).toString('base64'));
  });

  it('requires DATABASE_URL, SECRET_ENCRYPTION_KEY, CATALOG_HIT_HMAC_SECRET, and BANK_RECONCILIATION_IBAN_HMAC_SECRET in development', () => {
    const validationError = expectEnvError({ NODE_ENV: 'development' });
    expect(validationError.missing).toEqual([
      'DATABASE_URL',
      'SECRET_ENCRYPTION_KEY',
      'CATALOG_HIT_HMAC_SECRET',
      'BANK_RECONCILIATION_IBAN_HMAC_SECRET',
    ]);
  });

  it('does not require Firebase, FRONTEND_URL, or worker secret in development', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/core',
        SECRET_ENCRYPTION_KEY: VALID_ENCRYPTION_KEY,
        CATALOG_HIT_HMAC_SECRET: 'catalog-hit-dev-secret',
        BANK_RECONCILIATION_IBAN_HMAC_SECRET:
          'bank-reconciliation-iban-dev-secret',
      }),
    ).not.toThrow();
  });

  it('allows the existing test/e2e fixture env with no production secrets', () => {
    expect(() => validateEnv({ NODE_ENV: 'test' })).not.toThrow();
    expect(() =>
      validateEnv({ NODE_ENV: 'test', DATABASE_URL: '' }),
    ).not.toThrow();
  });

  it('parses optional REDIS_URL when provided', () => {
    const env = validateEnv(
      productionEnv({
        REDIS_URL: 'redis://10.0.0.3:6379',
      }),
    );
    expect(env.REDIS_URL).toBe('redis://10.0.0.3:6379');
  });

  it('allows REDIS_URL to be undefined in development and production', () => {
    const env = validateEnv(productionEnv());
    expect(env.REDIS_URL).toBeUndefined();
  });

  it('defaults branded invoice writing off and parses its explicit setting', () => {
    expect(validateEnv(productionEnv()).INVOICE_BRANDING_WRITER_ENABLED).toBe(
      false,
    );
    expect(
      validateEnv(productionEnv({ INVOICE_BRANDING_WRITER_ENABLED: 'true' }))
        .INVOICE_BRANDING_WRITER_ENABLED,
    ).toBe(true);
  });

  it('requires cron OIDC env when SCHEDULER_MODE is http', () => {
    const error = expectEnvError(
      productionEnv({
        SCHEDULER_MODE: 'http',
      }),
    );
    expect(error.missing).toEqual(
      expect.arrayContaining(['CRON_OIDC_AUDIENCE', 'CRON_INVOKER_SA_EMAIL']),
    );
    expect(() =>
      validateEnv(
        productionEnv({
          SCHEDULER_MODE: 'http',
          CRON_OIDC_AUDIENCE: 'https://core-api-example.run.app',
          CRON_INVOKER_SA_EMAIL:
            'scheduler-invoker@example-project.iam.gserviceaccount.com',
        }),
      ),
    ).not.toThrow();

    const placeholderError = expectEnvError(
      productionEnv({
        SCHEDULER_MODE: 'http',
        CRON_OIDC_AUDIENCE: 'PLACEHOLDER_CORE_API_RUN_APP_URL',
        CRON_INVOKER_SA_EMAIL: 'PLACEHOLDER_CLOUD_SCHEDULER_INVOKER_SA_EMAIL',
      }),
    );
    expect(placeholderError.invalid).toEqual(
      expect.arrayContaining(['CRON_OIDC_AUDIENCE', 'CRON_INVOKER_SA_EMAIL']),
    );
  });

  it('rejects unknown SCHEDULER_MODE values', () => {
    const error = expectEnvError(
      productionEnv({
        SCHEDULER_MODE: 'not-a-real-mode',
      }),
    );
    expect(error.invalid).toContain('SCHEDULER_MODE');
  });
});

describe('trusted proxy env validation', () => {
  it.each([
    ['TRUSTED_PROXY_HOPS', 'true'],
    ['TRUSTED_PROXY_HOPS', '99'],
    ['TRUSTED_PROXY_CIDRS', 'not-a-cidr'],
    ['TRUSTED_PROXY_CIDRS', '10.0.0.0/33'],
  ])('rejects %s=%s at boot under its own key', (key, value) => {
    const error = expectEnvError(productionEnv({ [key]: value }));
    expect(error.invalid).toContain(key);
  });
});

describe('validateEnv NODE_ENV', () => {
  it('rejects an unknown NODE_ENV instead of falling back to development', () => {
    expect(expectEnvError({ NODE_ENV: 'staging' }).invalid).toContain(
      'NODE_ENV',
    );
  });

  it.each([undefined, '', '  '])('treats %j as development', (value) => {
    expect(validateEnv(productionEnv({ NODE_ENV: value })).NODE_ENV).toBe(
      'development',
    );
  });
});

describe('validateEnv production safety guards', () => {
  const demoOn = { LANDING_DEMO_ACCESS_ENABLED: 'true' };

  it('aborts when the demo is active and Turnstile is off', () => {
    expect(expectEnvError(productionEnv(demoOn)).invalid).toContain(
      'LANDING_DEMO_TURNSTILE_ENABLED',
    );
  });

  it('aborts when Turnstile is on but the secret is missing', () => {
    expect(
      expectEnvError(
        productionEnv({ ...demoOn, LANDING_DEMO_TURNSTILE_ENABLED: 'true' }),
      ).missing,
    ).toContain('LANDING_DEMO_TURNSTILE_SECRET');
  });

  it('accepts the demo with Turnstile and secret, and without the demo', () => {
    expect(() =>
      validateEnv(
        productionEnv({
          ...demoOn,
          LANDING_DEMO_TURNSTILE_ENABLED: 'true',
          LANDING_DEMO_TURNSTILE_SECRET: 'secret',
        }),
      ),
    ).not.toThrow();
    expect(() => validateEnv(productionEnv())).not.toThrow();
  });

  it('does not require Turnstile outside production', () => {
    expect(() =>
      validateEnv(productionEnv({ NODE_ENV: 'development', ...demoOn })),
    ).not.toThrow();
  });

  it('rejects the fake DMS adapter in production only', () => {
    expect(
      expectEnvError(
        productionEnv({ AUTOSCOUT24_DMS_USE_FAKE_ADAPTER: 'true' }),
      ).invalid,
    ).toContain('AUTOSCOUT24_DMS_USE_FAKE_ADAPTER');
    expect(() =>
      validateEnv(
        productionEnv({
          NODE_ENV: 'development',
          AUTOSCOUT24_DMS_USE_FAKE_ADAPTER: 'true',
        }),
      ),
    ).not.toThrow();
  });

  it('rejects local import storage in production only', () => {
    expect(
      expectEnvError(productionEnv({ IMPORT_UPLOAD_STORAGE: 'local' })).invalid,
    ).toContain('IMPORT_UPLOAD_STORAGE');
    expect(() =>
      validateEnv(
        productionEnv({
          NODE_ENV: 'development',
          IMPORT_UPLOAD_STORAGE: 'local',
        }),
      ),
    ).not.toThrow();
  });
});

describe('DOCUMENTED_ENV_KEYS', () => {
  it('matches keys documented in .env.example', () => {
    const examplePath = join(import.meta.dirname, '../../.env.example');
    const example = readFileSync(examplePath, 'utf8');
    const exampleKeys = new Set(
      [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map(
        (match) => match[1],
      ),
    );

    expect([...DOCUMENTED_ENV_KEYS].sort()).toEqual([...exampleKeys].sort());
  });
});

function expectEnvError(env: NodeJS.ProcessEnv): EnvValidationError {
  try {
    validateEnv(env);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return error as EnvValidationError;
  }
  throw new Error('expected EnvValidationError');
}
