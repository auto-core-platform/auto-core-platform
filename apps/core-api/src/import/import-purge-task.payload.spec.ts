import { describe, expect, it } from '@jest/globals';
import {
  signImportPurgeTaskPayload,
  verifyImportPurgeTaskPayload,
  type ImportPurgeTaskPayload,
} from './import-purge-task.payload.js';

describe('ImportPurgeTaskPayload', () => {
  const secret = 'super-secret-worker-key-12345';
  const payload: ImportPurgeTaskPayload = {
    runId: '123e4567-e89b-12d3-a456-426614174000',
    sequence: 0,
  };

  it('signs and verifies payload successfully with matching secret', () => {
    const signed = signImportPurgeTaskPayload(payload, secret);
    expect(signed.signature).toBeDefined();
    expect(typeof signed.signature).toBe('string');

    const verified = verifyImportPurgeTaskPayload(signed, secret);
    expect(verified).toEqual(payload);
  });

  it('throws error when secret does not match', () => {
    const signed = signImportPurgeTaskPayload(payload, secret);
    expect(() => verifyImportPurgeTaskPayload(signed, 'wrong-secret')).toThrow(
      'Invalid import purge task signature',
    );
  });

  it('throws error when sequence or runId is tampered with', () => {
    const signed = signImportPurgeTaskPayload(payload, secret);
    const tampered = { ...signed, sequence: 1 };
    expect(() => verifyImportPurgeTaskPayload(tampered, secret)).toThrow(
      'Invalid import purge task signature',
    );
  });

  it('rejects a non-integer or negative sequence before it can drive the batch chain', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(() =>
      verifyImportPurgeTaskPayload(
        {
          ...payload,
          sequence: -1,
          iat: now,
          exp: now + 3600,
          signature: 'a'.repeat(64),
        },
        secret,
      ),
    ).toThrow('Invalid import purge task payload structure');
    expect(() =>
      verifyImportPurgeTaskPayload(
        {
          ...payload,
          sequence: 1.5,
          iat: now,
          exp: now + 3600,
          signature: 'a'.repeat(64),
        },
        secret,
      ),
    ).toThrow('Invalid import purge task payload structure');
  });
});
