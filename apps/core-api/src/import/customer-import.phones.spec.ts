import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  toPhoneColumns,
  type CustomerPhone,
} from '../customer/customer-phones.js';
import {
  planCustomerDryRunRow,
  type CustomerMatchContext,
} from './customer-import.logic.js';
import {
  importedPhoneChanges,
  planImportedPhones,
} from './customer-import.phones.js';
import type {
  ImportJobOptions,
  ImportRowIssue,
  NormalizedCustomerRow,
} from './import.types.js';

const MOBILE: CustomerPhone = {
  phone: '0664 1234567',
  kind: 'MOBILE',
  note: 'ab 17 Uhr',
};
const WORK: CustomerPhone = {
  phone: '0316 555',
  kind: 'WORK',
  note: 'Partner',
};
const plain = (phone: string): CustomerPhone => ({
  phone,
  kind: null,
  note: null,
});
const FIVE = ['01 1', '01 2', '01 3', '01 4', '01 5'].map(plain);

const plan = (
  stored: CustomerPhone[],
  payload: Record<string, unknown>,
  options: ImportJobOptions = {},
) => planImportedPhones(stored, payload, options);

describe('planImportedPhones (AUT-4905)', () => {
  it('makes the first filled column the preferred number of a customer without numbers', () => {
    expect(
      plan([], { phone: null, phone_other: '03', phone_home: '01' }).next,
    ).toEqual([
      { phone: '01', kind: 'HOME', note: null },
      { phone: '03', kind: 'OTHER', note: null },
    ]);
  });

  it('keeps one entry when phone and a kind column hold the same number', () => {
    expect(
      plan([], { phone: '+43 664 1234567', phone_mobile: '0664 1234567' }).next,
    ).toEqual([{ phone: '+43 664 1234567', kind: 'MOBILE', note: null }]);
  });

  it('takes the first column for a number that two kind columns hold', () => {
    const payload = { phone_mobile: '0664 1', phone_work: '+43 664 1' };
    const first = plan([], payload);
    expect(first.next).toEqual([
      { phone: '0664 1', kind: 'MOBILE', note: null },
    ]);
    expect(plan(first.next, payload).changed).toBe(false);
  });

  it.each<[string, CustomerPhone[], Record<string, unknown>]>([
    ['a new customer', [], { phone: '01 9', phone_work: '0316 555' }],
    ['a known number', [MOBILE], { phone_work: '0316 555' }],
    [
      'a replaced preferred number',
      [MOBILE, WORK],
      { phone: '01 9', phone_mobile: '0664 1234567' },
    ],
    ['a swap', [MOBILE, WORK], { phone: '+43 316 555' }],
    ['a full list', FIVE, { phone: '01 9', phone_work: '0316 555' }],
  ])('changes nothing on a repeated import: %s', (_case, stored, payload) => {
    const first = plan(stored, payload);
    const repeated = plan(first.next, payload);

    expect(first.changed).toBe(true);
    expect(repeated.changed).toBe(false);
    expect(repeated.next).toEqual(first.next);
  });

  it('adds a new number and keeps the ones the file does not name', () => {
    expect(plan([MOBILE, WORK], { phone_home: '01 9' })).toEqual({
      next: [MOBILE, WORK, { phone: '01 9', kind: 'HOME', note: null }],
      changed: true,
      dropped: [],
    });
  });

  it('writes the kind of a known number in any spelling and keeps number and note', () => {
    expect(plan([MOBILE, WORK], { phone_home: '+43 316 555' }).next).toEqual([
      MOBILE,
      { ...WORK, kind: 'HOME' },
    ]);
  });

  it('swaps the preferred number with a stored one', () => {
    expect(plan([MOBILE, WORK], { phone: '0316 555' }).next).toEqual([
      WORK,
      MOBILE,
    ]);
  });

  it('keeps the note of a replaced preferred number that a kind column names', () => {
    expect(
      plan([MOBILE], { phone: '01 9', phone_mobile: '0664 1234567' }).next,
    ).toEqual([plain('01 9'), MOBILE]);
  });

  it('keeps five numbers and names the column that no longer fits', () => {
    const result = plan(FIVE, { phone_work: '0316 555', phone_home: '01 2' });

    expect(result.dropped).toEqual(['phone_work']);
    expect(result.next).toEqual([
      FIVE[0],
      { ...FIVE[1], kind: 'HOME' },
      ...FIVE.slice(2),
    ]);
  });

  it('keeps a stored preferred number that the file names when `phone` finds no free place', () => {
    const stored = [MOBILE, ...FIVE.slice(1)];
    const payload = { phone: '01 9', phone_home: '0664 1234567' };
    const first = plan(stored, payload);

    expect(first.next).toEqual([{ ...MOBILE, kind: 'HOME' }, ...FIVE.slice(1)]);
    expect(first.dropped).toEqual(['phone']);
    expect(plan(first.next, payload).changed).toBe(false);
    expect(importedPhoneChanges(stored, payload, {})).toEqual([
      { field: 'phone_home', old: null, new: '0664 1234567' },
    ]);
  });

  it('gives the last free place to the replaced number, not to a new one', () => {
    const result = plan([MOBILE, ...FIVE.slice(2)], {
      phone: '01 9',
      phone_home: '0316 555',
      phone_other: '0664 1234567',
    });

    expect(result.next).toEqual([
      plain('01 9'),
      ...FIVE.slice(2),
      { ...MOBILE, kind: 'OTHER' },
    ]);
    expect(result.dropped).toEqual(['phone_home']);
  });

  describe('fill empty fields only', () => {
    const fill = { fill_empty_only: true };

    it('adds numbers to a customer with only the preferred one and leaves that one', () => {
      const payload = { phone: '01 9', phone_work: '0316 555' };
      const first = plan([MOBILE], payload, fill);
      expect(first.next).toEqual([MOBILE, { ...WORK, note: null }]);
      expect(plan(first.next, payload, fill).changed).toBe(false);
    });

    it('adds nothing to a customer with further numbers and does not warn', () => {
      expect(plan([MOBILE, WORK], { phone_home: '01 9' }, fill)).toEqual({
        next: [MOBILE, WORK],
        changed: false,
        dropped: [],
      });
    });

    it('fills only an empty kind', () => {
      expect(
        plan(
          [MOBILE, plain('0316 555')],
          { phone_home: '0664 1234567', phone_work: '0316 555' },
          fill,
        ).next,
      ).toEqual([MOBILE, { ...plain('0316 555'), kind: 'WORK' }]);
    });
  });
});

describe('importedPhoneChanges (AUT-4905)', () => {
  it('lists a number under its own column when the file has no preferred one', () => {
    expect(importedPhoneChanges([], { phone_work: '0316 555' }, {})).toEqual([
      { field: 'phone_work', old: null, new: '0316 555' },
    ]);
  });

  it('leaves out a number that does not fit any more', () => {
    expect(importedPhoneChanges(FIVE, { phone_work: '0316 555' }, {})).toEqual(
      [],
    );
  });
});

describe('customer dry run with several numbers (AUT-4905)', () => {
  const ROW: NormalizedCustomerRow = {
    external_id: 'K1',
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Anna',
    last_name: 'Mayr',
    email: null,
    phone: null,
    vat_id: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
  };

  function dryRun(stored: CustomerPhone[], cells: Record<string, string>) {
    const context: CustomerMatchContext = {
      mappingByExternalId: new Map([['K1', 'cust-1']]),
      customerByEmail: new Map(),
      customerById: new Map([
        ['cust-1', { ...ROW, ...toPhoneColumns(stored) }],
      ]),
      duplicateNameKeys: new Set(),
      externalIdSeenInFile: new Map(),
      emailHoldersInFile: new Map(),
    };
    const warnings: ImportRowIssue[] = [];
    return planCustomerDryRunRow(
      1,
      { ...ROW, ...cells },
      context,
      { update_existing: true },
      warnings,
    );
  }

  it('skips a customer that already has every number of the row', () => {
    expect(
      dryRun([MOBILE, WORK], {
        phone: '0664 1234567',
        phone_work: '+43 316 555',
      }),
    ).toMatchObject({ action: ImportRowAction.SKIP, warnings: [] });
  });

  it('updates a customer that lacks the work number and plans the column', () => {
    expect(dryRun([MOBILE], { phone_work: '0316 555' })).toMatchObject({
      action: ImportRowAction.UPDATE,
      normalized: { phone_work: '0316 555' },
      warnings: [],
    });
  });

  it('warns about a sixth number and writes nothing', () => {
    expect(dryRun(FIVE, { phone_work: '0316 555' })).toMatchObject({
      action: ImportRowAction.SKIP,
      warnings: [{ code: 'IMPORT_CUSTOMER_PHONES_FULL', field: 'phone_work' }],
    });
  });
});
