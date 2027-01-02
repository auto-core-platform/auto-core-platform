import { redactPersonalData } from './redact-personal-data.js';
import {
  sanitizePrismaErrorForSentry,
  sanitizePrismaErrorMessage,
  sanitizePrismaMeta,
} from './sanitize-prisma-error.js';

describe('redactPersonalData (S31)', () => {
  it('masks Bearer, Basic, API keys, JWTs, signed URL params, and upper/lowercase IBANs', () => {
    const jwt =
      'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1LTEyMzQ1Njc4OTAifQ.sig1234567890';
    const text = [
      `Authorization: Bearer ${jwt}`,
      'Authorization: Basic dXNlcjpzZWNyZXQ=',
      'key=acp_live_01234567-89ab-cdef-0123-456789abcdef_deadbeef',
      `raw=${jwt}`,
      'https://storage.googleapis.com/b/k?X-Goog-Signature=abc123&X-Goog-Credential=foo%2Fbar&GoogleAccessId=sa@p.iam',
      'iban1=AT61 1904 3002 3457 3201',
      'iban2=de89370400440532013000',
      'email=user@example.at',
    ].join(' ');

    const redacted = redactPersonalData(text);
    expect(redacted).not.toContain('eyJhbGciOiJSUzI1NiJ9');
    expect(redacted).not.toContain('dXNlcjpzZWNyZXQ=');
    expect(redacted).not.toContain('acp_live_');
    expect(redacted).not.toContain('abc123');
    expect(redacted).not.toContain('AT61 1904 3002 3457 3201');
    expect(redacted).not.toContain('de89370400440532013000');
    expect(redacted).not.toContain('user@example.at');
    expect(redacted).toContain('Bearer :redacted');
    expect(redacted).toContain('Basic :redacted');
    expect(redacted).toContain(':api-key');
    expect(redacted).toContain(':jwt');
    expect(redacted).toContain('X-Goog-Signature=:redacted');
    expect(redacted).toContain(':iban');
    expect(redacted).toContain(':email');
  });

  it.each([
    ['AT611904300234573201', ' not'],
    ['AT611904300234573201', ' from'],
    ['AT611904300234573201', ' is invalid'],
    ['BE68539007547034', ' not'],
    ['BE68539007547034', ' from'],
    ['BE68539007547034', ' is invalid'],
  ])('masks compact IBAN %s followed by "%s"', (iban, suffix) => {
    expect(redactPersonalData(`${iban}${suffix}`)).toBe(`:iban${suffix}`);
  });

  it('masks GCS V2 Signature query parameter without masking non-query text', () => {
    const url =
      'https://storage.googleapis.com/b/k?GoogleAccessId=sa@p.iam&Expires=123&Signature=abc%2Bdef';
    const redacted = redactPersonalData(`${url} Signature=John`);
    expect(redacted).not.toContain('sa@p.iam');
    expect(redacted).not.toContain('abc%2Bdef');
    expect(redacted).toContain('GoogleAccessId=:redacted');
    expect(redacted).toContain('Signature=:redacted');
    expect(redacted).toContain('Signature=John');
  });

  it('masks two consecutive space-separated spaced IBANs', () => {
    expect(
      redactPersonalData(
        'AT61 1904 3002 3457 3201 DE89 3704 0044 0532 0130 00',
      ),
    ).toBe(':iban :iban');
  });

  it('does not mask hex digests that fail ISO-13616 mod-97 IBAN checksum', () => {
    const hash = 'ab1234567890abcdef1234567890abcd';
    expect(redactPersonalData(`hash=${hash}`)).toBe(`hash=${hash}`);
  });
});

describe('sanitize-prisma-error (S31)', () => {
  it('keeps only structural Prisma meta fields', () => {
    expect(
      sanitizePrismaMeta({
        target: ['email'],
        modelName: 'Customer',
        driverAdapterError: 'secret value',
        cause: 'raw db detail',
      }),
    ).toEqual({ target: ['email'], modelName: 'Customer' });
  });

  it('strips Prisma invocation argument dumps while preserving frames', () => {
    const raw =
      'Invalid `prisma.customer.create()` invocation:\n{\n  data: { name: "Max Muster", iban: "AT611904300234573201" }\n}';
    expect(sanitizePrismaErrorMessage(raw)).toBe(
      'Invalid `prisma.customer.create()` invocation (arguments redacted)',
    );
    const err = new Error(raw);
    err.name = 'PrismaClientValidationError';
    err.stack = `${err.name}: ${raw}\n    at CustomerService.create (src/customer.ts:10:5)`;
    const copy = sanitizePrismaErrorForSentry(err);
    expect(copy.message).not.toContain('Max Muster');
    expect(copy.stack).not.toContain('Max Muster');
    expect(copy.stack).toContain('at CustomerService.create');
  });
});
