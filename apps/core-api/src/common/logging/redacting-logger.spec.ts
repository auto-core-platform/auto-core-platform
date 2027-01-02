import { afterEach, describe, expect, it, vi } from 'vitest';
import { redactPersonalData } from './redact-personal-data.js';
import { RedactingLogger } from './redacting-logger.js';

describe('redactPersonalData', () => {
  it('masks e-mail addresses, IBANs and international phone numbers', () => {
    expect(
      redactPersonalData(
        'Kundin jörg.müller+x@example.co.at, AT61 1904 3002 3457 3201, +43 664 1234567',
      ),
    ).toBe('Kundin :email, :iban, :phone');
  });

  it('keeps ids, amounts and timestamps readable', () => {
    const text =
      'order 550e8400-e29b-41d4-a716-446655440000 RE-2026-0016 1336.32 at 2026-12-26T18:00:00Z';
    expect(redactPersonalData(text)).toBe(text);
  });
});

describe('RedactingLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('masks personal data in the message and in the stack trace it writes', () => {
    const written: string[] = [];
    const capture = (chunk: string | Uint8Array): boolean => {
      written.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);

    new RedactingLogger().error(
      'Mail to anna@example.com failed',
      'Error: anna@example.com\n    at send (mail.ts:1:1)',
      'Mail',
    );

    const output = written.join('');
    expect(output).toContain('Mail to :email failed');
    expect(output).toContain('at send (mail.ts:1:1)');
    expect(output).not.toContain('anna@example.com');
  });
});
