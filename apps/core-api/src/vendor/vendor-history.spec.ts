import { describe, expect, it } from 'vitest';
import { toVendorHistory, type VendorHistoryRow } from './vendor-history.js';

const IBAN = 'AT611904300234573201';
const MASKED = 'AT61************3201';
const occurred = new Date('2026-01-01T10:00:00Z');
const actors = new Map([
  ['uid-1', { name: 'Berta Buch', email: 'buchhaltung@example.test' }],
]);

const row = (patch: Partial<VendorHistoryRow>): VendorHistoryRow => ({
  action: 'UPDATE',
  before: {},
  after: {},
  changed_fields: [],
  actor_user_id: 'uid-1',
  occurred_at: occurred,
  ...patch,
});

describe('toVendorHistory (AUT-3726)', () => {
  it('shows the creation with the first IBAN masked and the actor by name', () => {
    const [entry] = toVendorHistory(
      [row({ action: 'CREATE', before: null, after: { iban: IBAN } })],
      actors,
    );
    expect(entry).toMatchObject({
      action: 'CREATE',
      actorName: 'Berta Buch',
      actorEmail: 'buchhaltung@example.test',
      changes: [
        { field: 'iban', hasValues: true, oldValue: null, newValue: MASKED },
      ],
    });
    expect(JSON.stringify(entry)).not.toContain(IBAN);
  });

  it('keeps a creation without bank details', () => {
    expect(
      toVendorHistory([row({ action: 'CREATE', after: { iban: null } })]),
    ).toEqual([
      expect.objectContaining({
        action: 'CREATE',
        changes: [],
        actorName: null,
        actorEmail: null,
      }),
    ]);
  });

  it('shows values of terms and numbers and names the fields the log omits', () => {
    const [entry] = toVendorHistory([
      row({
        before: {
          payment_term_days: null,
          account_number: '70001',
          address_street: '[OMITTED]',
        },
        after: {
          payment_term_days: 30,
          account_number: '70002',
          address_street: '[OMITTED]',
        },
        changed_fields: [
          'account_number',
          'address_city',
          'address_street',
          'payment_term_days',
          'updatedAt',
        ],
      }),
    ]);
    expect(entry.changes).toEqual([
      {
        field: 'accountNumber',
        hasValues: true,
        oldValue: '70001',
        newValue: '70002',
      },
      {
        field: 'paymentTermDays',
        hasValues: true,
        oldValue: null,
        newValue: '30',
      },
      { field: 'address', hasValues: false, oldValue: null, newValue: null },
    ]);
  });

  it('shows no values for a number an older row did not keep', () => {
    const [entry] = toVendorHistory([
      row({
        before: { account_number: '[OMITTED]' },
        after: { account_number: '[OMITTED]' },
        changed_fields: ['account_number'],
      }),
    ]);
    expect(entry.changes[0]).toMatchObject({ hasValues: false });
  });

  it('adds the phone confirmation to an IBAN change only', () => {
    const confirmation = {
      contactName: 'Frau Huber',
      confirmedOn: '2026-01-01',
    };
    const after = { bank_confirmation_id: 'c-1' };
    const entries = toVendorHistory(
      [
        row({ after, changed_fields: ['iban'] }),
        row({ after, changed_fields: ['bic'] }),
      ],
      actors,
      new Map([['c-1', confirmation]]),
    );
    expect(entries.map((entry) => entry.confirmation)).toEqual([
      confirmation,
      null,
    ]);
  });

  it('leaves out updates without a master data column', () => {
    expect(
      toVendorHistory([row({ changed_fields: ['updatedAt'] }), row({})]),
    ).toEqual([]);
  });
});
