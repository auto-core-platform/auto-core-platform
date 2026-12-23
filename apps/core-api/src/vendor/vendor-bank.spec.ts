import { BadRequestException } from '@nestjs/common';
import {
  maskBic,
  maskIban,
  normalizeVendorBank,
  toVendorBankChanges,
} from './vendor-bank.js';

function issuesOf(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return (error as BadRequestException).getResponse();
  }
  return undefined;
}

describe('normalizeVendorBank', () => {
  it('compacts and upper-cases a valid IBAN and BIC', () => {
    expect(
      normalizeVendorBank({
        iban: 'at61 1904 3002 3457 3201',
        bic: ' bkauatww ',
      }),
    ).toEqual({ iban: 'AT611904300234573201', bic: 'BKAUATWW' });
  });

  it('leaves fields that were not sent out and clears empty ones', () => {
    expect(normalizeVendorBank({})).toEqual({});
    expect(normalizeVendorBank({ iban: '  ', bic: null })).toEqual({
      iban: null,
      bic: null,
    });
  });

  it('rejects a wrong check digit with a field issue and code', () => {
    expect(
      issuesOf(() => normalizeVendorBank({ iban: 'AT611904300234573202' })),
    ).toMatchObject({
      code: 'VENDOR_VALIDATION_FAILED',
      field_issues: [{ field: 'iban', code: 'VENDOR_IBAN_INVALID' }],
    });
  });

  it('reports IBAN and BIC issues together', () => {
    expect(
      issuesOf(() => normalizeVendorBank({ iban: 'x', bic: '12' })),
    ).toMatchObject({
      field_issues: [
        { field: 'iban', code: 'VENDOR_IBAN_INVALID' },
        { field: 'bic', code: 'VENDOR_BIC_INVALID' },
      ],
    });
  });
});

describe('masking', () => {
  it('keeps IBAN country, check digits and last four characters', () => {
    expect(maskIban('AT611904300234573201')).toBe('AT61************3201');
  });
  it('keeps the BIC bank code', () => {
    expect(maskBic('BKAUATWW')).toBe('BKAU****');
  });
});

describe('toVendorBankChanges', () => {
  const occurred = new Date('2026-01-01T10:00:00Z');
  it('lists changed bank fields masked and ignores other updates', () => {
    const changes = toVendorBankChanges(
      [
        {
          before: { iban: null, bic: 'BKAUATWW', name: 'A' },
          after: { iban: 'AT611904300234573201', bic: 'BKAUATWW', name: 'B' },
          actor_user_id: 'uid-1',
          occurred_at: occurred,
        },
        {
          before: { name: 'A' },
          after: { name: 'B' },
          actor_user_id: null,
          occurred_at: occurred,
        },
      ],
      new Map([['uid-1', 'buchhaltung@example.test']]),
    );
    expect(changes).toEqual([
      {
        field: 'iban',
        oldValue: null,
        newValue: 'AT61************3201',
        actorEmail: 'buchhaltung@example.test',
        occurredAt: occurred,
        confirmation: null,
      },
    ]);
  });
});
