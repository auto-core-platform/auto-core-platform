import { describe, expect, it } from 'vitest';
import {
  signDomainEventConsumerTaskPayload,
  verifyDomainEventConsumerTaskPayload,
} from './domain-event-consumer-task.payload.js';

const SECRET = 'domain-event-consumer-test-secret';
const CLAIMS = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  consumerKey: 'workshop_estimate.decided.v1:internal_notice',
};

describe('verifyDomainEventConsumerTaskPayload', () => {
  it('returns the signed claims for a valid signature', () => {
    const payload = signDomainEventConsumerTaskPayload(CLAIMS, SECRET);

    expect(verifyDomainEventConsumerTaskPayload(payload, SECRET)).toEqual(
      CLAIMS,
    );
  });

  it.each([
    { label: 'mismatched', change: () => '0'.repeat(64) },
    { label: 'missing', change: () => undefined },
    { label: 'non-string', change: () => 123 },
    { label: 'non-hex', change: (valid: string) => `${valid.slice(1)}z` },
    { label: 'wrong-length', change: (valid: string) => valid.slice(1) },
  ])(
    'rejects a $label signature with a typed error instead of a retryable generic failure',
    ({ change }) => {
      // Only the signature is wrong: window and claims are those of a signed payload.
      const signed = signDomainEventConsumerTaskPayload(CLAIMS, SECRET);
      let error: unknown;
      try {
        verifyDomainEventConsumerTaskPayload(
          { ...signed, signature: change(signed.signature) },
          SECRET,
        );
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({
        name: 'InvalidDomainEventConsumerTaskSignatureError',
      });
    },
  );
});
