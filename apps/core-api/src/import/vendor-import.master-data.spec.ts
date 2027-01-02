import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  normalizeVendorRow,
  planVendorDryRunRow,
  type VendorMatchContext,
  type VendorSnapshot,
} from './vendor-import.logic.js';
import { mergeVendorContacts } from './vendor-import.merge.js';
import { indexVendorTwin } from './vendor-import.warnings.js';
import type { ImportJobOptions } from './import.types.js';

const IBAN = 'AT611904300234573201';
const OTHER_IBAN = 'DE89370400440532013000';

function context(): VendorMatchContext {
  return {
    mappingByExternalId: new Map(),
    vendorByAccountNumber: new Map(),
    vendorsByEmail: new Map(),
    vendorById: new Map(),
    claimedVendorIds: new Set(),
    brandByName: new Map(),
    externalIdSeenInFile: new Map(),
    accountNumberSeenInFile: new Map(),
    twins: new Map(),
  };
}

const stored: VendorSnapshot = {
  name: 'Teile Müller GmbH',
  account_number: '70001',
  email: null,
  address_street: null,
  address_zip: null,
  address_city: null,
  address_country: 'AT',
  brand_ids: [],
  vat_id: 'ATU12345678',
  iban: IBAN,
  payment_term_days: 14,
  contacts: [],
};

function withStored(): VendorMatchContext {
  const ctx = context();
  ctx.vendorById.set('vendor-1', stored);
  ctx.vendorByAccountNumber.set('70001', 'vendor-1');
  indexVendorTwin(ctx.twins, 'vendor-1', stored);
  return ctx;
}

function plan(
  record: Record<string, string>,
  ctx: VendorMatchContext = context(),
  options: ImportJobOptions = { update_existing: true },
  rowNo = 2,
) {
  const mapping = Object.fromEntries(Object.keys(record).map((k) => [k, k]));
  const normalized = normalizeVendorRow(record, mapping, ctx);
  if (!normalized.row) {
    return {
      action: ImportRowAction.ERROR,
      errors: normalized.issues,
      warnings: normalized.warnings,
      normalized: null,
    };
  }
  return planVendorDryRunRow(
    rowNo,
    normalized.row,
    ctx,
    options,
    normalized.warnings,
  );
}

const codes = (issues: Array<{ code: string }>) => issues.map((i) => i.code);

describe('vendor import master data (AUT-3718)', () => {
  it('needs only the name: no supplier number, no account number', () => {
    const planned = plan({ name: 'Nur Name KG' });

    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.errors).toEqual([]);
    expect(planned.normalized).toMatchObject({
      external_id: '',
      account_number: null,
    });
  });

  it('accepts two rows without any number', () => {
    const ctx = context();
    plan({ name: 'Erste KG' }, ctx);

    const second = plan({ name: 'Zweite KG' }, ctx, {}, 3);

    expect(second.action).toBe(ImportRowAction.CREATE);
    expect(second.errors).toEqual([]);
  });

  it('keeps a repeated account number an error, ignoring case', () => {
    const ctx = context();
    plan({ name: 'Erste KG', account_number: 'ab-1' }, ctx);

    const second = plan(
      { name: 'Zweite KG', account_number: 'AB-1' },
      ctx,
      {},
      3,
    );

    expect(codes(second.errors)).toEqual([
      'IMPORT_DUPLICATE_ACCOUNT_NUMBER_IN_FILE',
    ]);
  });

  it('reads every record field with German numbers', () => {
    const planned = plan({
      name: 'Voll GmbH',
      phone: '0732 123456',
      contact_name: 'Maria Muster',
      contact_role: 'Verkauf',
      contact_phone: '0732 123457',
      contact_email: 'maria@example.com',
      vat_id: 'ATU 1234 5678',
      iban: 'at61 1904 3002 3457 3201',
      bic: 'bkauatww',
      own_customer_number: '4711',
      payment_term_days: '30',
      skonto_days: '14',
      skonto_percent: '2,5 %',
    });

    expect(planned.errors).toEqual([]);
    expect(planned.normalized).toMatchObject({
      phone: '0732 123456',
      contact: {
        name: 'Maria Muster',
        role: 'Verkauf',
        phone: '0732 123457',
        email: 'maria@example.com',
      },
      vat_id: 'ATU12345678',
      iban: IBAN,
      bic: 'BKAUATWW',
      own_customer_number: '4711',
      payment_term_days: 30,
      skonto_days: 14,
      skonto_percent: 2.5,
    });
  });

  it.each([
    [{ iban: 'AT611904300234573202' }, 'VENDOR_IBAN_INVALID'],
    [{ bic: 'X' }, 'VENDOR_BIC_INVALID'],
    [{ vat_id: 'ATU1' }, 'VENDOR_VAT_ID_INVALID'],
    [{ vat_id: 'ATU12345678', address_country: 'DE' }, 'VENDOR_VAT_ID_INVALID'],
    [{ address_country: 'XX' }, 'IMPORT_VALUE_INVALID'],
    [{ phone: 'abc' }, 'IMPORT_VALUE_INVALID'],
    [{ contact_phone: '0732 123457' }, 'IMPORT_VALUE_REQUIRED'],
    [{ payment_term_days: '14 Tage' }, 'IMPORT_VALUE_INVALID'],
    [{ skonto_percent: '101' }, 'IMPORT_VALUE_INVALID'],
    [{ skonto_days: '10' }, 'IMPORT_VENDOR_SKONTO_INCOMPLETE'],
    [
      { skonto_days: '30', skonto_percent: '2' },
      'IMPORT_VENDOR_SKONTO_WINDOW_TOO_LONG',
    ],
  ])('rejects %j like the supplier record', (fields, code) => {
    const planned = plan({ name: 'Prüf GmbH', ...fields });

    expect(planned.action).toBe(ImportRowAction.ERROR);
    expect(codes(planned.errors)).toContain(code);
  });

  it('checks Skonto days against the stored payment term on update', () => {
    const planned = plan(
      {
        name: stored.name,
        account_number: '70001',
        skonto_days: '14',
        skonto_percent: '2',
      },
      withStored(),
    );

    expect(codes(planned.errors)).toEqual([
      'IMPORT_VENDOR_SKONTO_WINDOW_TOO_LONG',
    ]);
  });

  it.each([
    [{ name: 'teile-müller' }, 'IMPORT_VENDOR_SAME_NAME'],
    [{ name: 'Andere KG', vat_id: 'ATU12345678' }, 'IMPORT_VENDOR_SAME_VAT_ID'],
    [{ name: 'Andere KG', iban: IBAN }, 'IMPORT_VENDOR_SAME_IBAN'],
  ])('warns about an existing look-alike for %j', (fields, code) => {
    const planned = plan(fields, withStored());

    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.warnings).toEqual([
      expect.objectContaining({ code, params: { name: stored.name } }),
    ]);
  });

  it('warns about look-alikes within one file', () => {
    const ctx = context();
    plan({ name: 'Doppel GmbH', iban: IBAN }, ctx);

    const second = plan({ name: 'Doppel', iban: IBAN }, ctx, {}, 3);

    expect(codes(second.warnings)).toEqual([
      'IMPORT_VENDOR_SAME_NAME',
      'IMPORT_VENDOR_SAME_IBAN',
    ]);
  });

  it('raises no warning about the supplier the row itself updates', () => {
    const planned = plan(
      { name: stored.name, account_number: '70001', own_customer_number: '1' },
      withStored(),
    );

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.warnings).toEqual([]);
  });

  it('never replaces a stored IBAN and says so', () => {
    const planned = plan(
      {
        name: stored.name,
        account_number: '70001',
        iban: OTHER_IBAN,
        bic: 'COBADEFF',
        own_customer_number: '1',
      },
      withStored(),
    );

    expect(codes(planned.warnings)).toEqual(['IMPORT_VENDOR_BANK_NOT_CHANGED']);
    expect(planned.normalized).toMatchObject({ iban: null, bic: null });
  });

  it('completes the same contact and appends a new one', () => {
    const maria = { name: 'Maria', role: null, phone: null, email: null };
    const eva = { ...maria, name: 'Eva' };

    expect(
      mergeVendorContacts([maria], { ...maria, phone: '1' }, false),
    ).toEqual([{ ...maria, phone: '1' }]);
    expect(mergeVendorContacts([maria], eva, false)).toEqual([maria, eva]);
    expect(mergeVendorContacts([maria], eva, true)).toBeNull();
    expect(mergeVendorContacts([maria], maria, false)).toBeNull();
  });
});
