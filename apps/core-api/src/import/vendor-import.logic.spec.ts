import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  normalizeVendorRow,
  claimNumberedVendors,
  planVendorDryRunRow,
  type VendorMatchContext,
} from './vendor-import.logic.js';
import type { ImportJobOptions } from './import.types.js';

function emptyVendorContext(
  brands: Array<{ id: number; name: string; normalized_name: string }> = [
    { id: 1, name: 'Bosch', normalized_name: 'bosch' },
    { id: 2, name: 'ATE', normalized_name: 'ate' },
  ],
): VendorMatchContext {
  const brandByName = new Map<string, { id: number; name: string }>();
  for (const b of brands) {
    brandByName.set(b.name.toLowerCase(), { id: b.id, name: b.name });
    brandByName.set(b.normalized_name.toLowerCase(), {
      id: b.id,
      name: b.name,
    });
  }
  return {
    mappingByExternalId: new Map(),
    vendorByAccountNumber: new Map(),
    vendorsByEmail: new Map(),
    vendorById: new Map(),
    claimedVendorIds: new Set(),
    brandByName,
    externalIdSeenInFile: new Map(),
    accountNumberSeenInFile: new Map(),
    twins: new Map(),
  };
}

const IDENTITY_MAPPING: Record<string, string> = {
  external_id: 'external_id',
  name: 'name',
  account_number: 'account_number',
  email: 'email',
  address_street: 'address_street',
  address_zip: 'address_zip',
  address_city: 'address_city',
  address_country: 'address_country',
  supported_brands: 'supported_brands',
};

describe('vendor-import.logic', () => {
  it('creates a vendor with account_number, address fields, and supported brands', () => {
    const context = emptyVendorContext();
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-001',
        name: 'Autoteile Süd GmbH',
        account_number: '70001',
        email: 'orders@autoteile-sued.example',
        address_street: 'Industriestraße 12',
        address_zip: '01010',
        address_city: 'Wien',
        address_country: 'AT',
        supported_brands: '["Bosch", "ATE"]',
      },
      IDENTITY_MAPPING,
      context,
    );

    expect(normalized.issues).toEqual([]);
    expect(normalized.row).not.toBeNull();

    const planned = planVendorDryRunRow(
      1,
      normalized.row!,
      context,
      {},
      normalized.warnings,
    );
    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.errors).toEqual([]);
    expect(planned.warnings).toEqual([]);
    expect(planned.normalized).toMatchObject({
      external_id: 'V-001',
      name: 'Autoteile Süd GmbH',
      account_number: '70001',
      email: 'orders@autoteile-sued.example',
      address_street: 'Industriestraße 12',
      address_zip: '01010',
      address_city: 'Wien',
      address_country: 'AT',
      brand_ids: [1, 2],
    });
  });

  it('keeps the email empty and adds no placeholder warning when email is missing', () => {
    const context = emptyVendorContext();
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-002',
        name: 'Ohne Mail GmbH',
        account_number: '70002',
        email: '',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '[]',
      },
      IDENTITY_MAPPING,
      context,
    );

    expect(normalized.issues).toEqual([]);
    expect(normalized.row?.email).toBeNull();
    expect(normalized.warnings).toEqual([]);
  });

  it('rejects unknown brands in supported_brands', () => {
    const context = emptyVendorContext();
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-003',
        name: 'Unknown Brand Vendor',
        account_number: '70003',
        email: 'v3@example.com',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '["NonExistentBrand"]',
      },
      IDENTITY_MAPPING,
      context,
    );

    expect(normalized.row).toBeNull();
    expect(normalized.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: IMPORT_ERROR_CODES.UNKNOWN_BRAND,
          field: 'supported_brands',
        }),
      ]),
    );
  });

  it('skips unchanged matched vendor on re-run (idempotent no-op)', () => {
    const context = emptyVendorContext();
    context.mappingByExternalId.set('V-001', 'vendor-id-1');
    context.vendorById.set('vendor-id-1', {
      name: 'Autoteile Süd GmbH',
      account_number: '70001',
      email: 'orders@autoteile-sued.example',
      address_street: null,
      address_zip: null,
      address_city: null,
      address_country: null,
      brand_ids: [1, 2],
    });

    const normalized = normalizeVendorRow(
      {
        external_id: 'V-001',
        name: 'Autoteile Süd GmbH',
        account_number: '70001',
        email: 'orders@autoteile-sued.example',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '["Bosch", "ATE"]',
      },
      IDENTITY_MAPPING,
      context,
    );

    const planned = planVendorDryRunRow(
      1,
      normalized.row!,
      context,
      { update_existing: true },
      normalized.warnings,
    );
    expect(planned.action).toBe(ImportRowAction.SKIP);
    expect(planned.entity_id).toBe('vendor-id-1');
  });

  it('plans an update when only the address differs and upper-cases the country', () => {
    const context = emptyVendorContext();
    context.mappingByExternalId.set('V-001', 'vendor-id-1');
    context.vendorById.set('vendor-id-1', {
      name: 'Autoteile Süd GmbH',
      account_number: '70001',
      email: 'orders@autoteile-sued.example',
      address_street: null,
      address_zip: null,
      address_city: null,
      address_country: null,
      brand_ids: [],
    });

    const normalized = normalizeVendorRow(
      {
        external_id: 'V-001',
        name: 'Autoteile Süd GmbH',
        account_number: '70001',
        email: 'orders@autoteile-sued.example',
        address_street: 'Ring 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'at',
        supported_brands: '',
      },
      IDENTITY_MAPPING,
      context,
    );
    expect(normalized.row?.address_country).toBe('AT');

    const planned = planVendorDryRunRow(
      1,
      normalized.row!,
      context,
      { update_existing: true },
      normalized.warnings,
    );
    expect(planned.action).toBe(ImportRowAction.UPDATE);
  });

  it('rejects a country that is neither a known name nor an ISO alpha-2 code', () => {
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-009',
        name: 'X',
        account_number: '1',
        email: 'x@example.com',
        address_country: 'Atlantis',
      },
      IDENTITY_MAPPING,
      emptyVendorContext(),
    );
    expect(normalized.row).toBeNull();
    expect(normalized.issues[0]).toMatchObject({ field: 'address_country' });
  });

  it('rejects duplicate account_number in the same file', () => {
    const context = emptyVendorContext();
    const row1 = normalizeVendorRow(
      {
        external_id: 'V-001',
        name: 'Vendor 1',
        account_number: '70001',
        email: 'v1@example.com',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '',
      },
      IDENTITY_MAPPING,
      context,
    );
    const p1 = planVendorDryRunRow(1, row1.row!, context, {}, row1.warnings);
    expect(p1.action).toBe(ImportRowAction.CREATE);

    const row2 = normalizeVendorRow(
      {
        external_id: 'V-002',
        name: 'Vendor 2',
        account_number: '70001',
        email: 'v2@example.com',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '',
      },
      IDENTITY_MAPPING,
      context,
    );
    const p2 = planVendorDryRunRow(2, row2.row!, context, {}, row2.warnings);
    expect(p2.action).toBe(ImportRowAction.ERROR);
    expect(p2.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_ACCOUNT_NUMBER_IN_FILE,
    );
  });

  it('rejects conflicting external_id vs account_number match', () => {
    const context = emptyVendorContext();
    context.mappingByExternalId.set('V-001', 'vendor-id-1');
    context.vendorByAccountNumber.set('70001', 'vendor-id-2');

    const normalized = normalizeVendorRow(
      {
        external_id: 'V-001',
        name: 'Vendor 1',
        account_number: '70001',
        email: 'v1@example.com',
        address_street: '',
        address_zip: '',
        address_city: '',
        address_country: '',
        supported_brands: '',
      },
      IDENTITY_MAPPING,
      context,
    );
    const planned = planVendorDryRunRow(
      1,
      normalized.row!,
      context,
      {},
      normalized.warnings,
    );
    expect(planned.action).toBe(ImportRowAction.ERROR);
    expect(planned.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT,
    );
  });
});

describe('vendor-import.logic shared e-mail (AUT-3705)', () => {
  const email = 'office@mueller-teile.example';
  const stored = {
    name: 'Teile Müller GmbH',
    account_number: '70001' as string | null,
    email,
    address_street: 'Werkstraße 1',
    address_zip: '1010',
    address_city: 'Wien' as string | null,
    address_country: 'AT',
    brand_ids: [1],
  };

  function contextWith(overrides: Partial<typeof stored> = {}) {
    const context = emptyVendorContext();
    const vendor = { ...stored, ...overrides };
    context.vendorById.set('vendor-1', vendor);
    context.vendorsByEmail.set(email, [
      {
        id: 'vendor-1',
        name: vendor.name,
        account_number: vendor.account_number,
      },
    ]);
    if (vendor.account_number) {
      context.vendorByAccountNumber.set(vendor.account_number, 'vendor-1');
    }
    return context;
  }

  function plan(
    context: VendorMatchContext,
    record: Record<string, string>,
    options: ImportJobOptions = { update_existing: true },
    rowNo = 1,
  ) {
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-9',
        name: 'Ganz andere Firma KG',
        account_number: '990001',
        email,
        ...record,
      },
      IDENTITY_MAPPING,
      context,
    );
    return planVendorDryRunRow(
      rowNo,
      normalized.row!,
      context,
      options,
      normalized.warnings,
    );
  }

  it('creates an own supplier and shows both names for another firm with the same e-mail', () => {
    const planned = plan(contextWith(), {});

    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.entity_id).toBeNull();
    expect(planned.warnings.map((w) => w.code)).toEqual([
      'VENDOR_EMAIL_IN_USE',
    ]);
    expect(planned.normalized).toMatchObject({
      email,
      email_match: {
        name: 'Teile Müller GmbH',
        account_number: '70001',
        vendor_id: 'vendor-1',
        selectable: true,
      },
      name_change: { from: 'Teile Müller GmbH', to: 'Ganz andere Firma KG' },
    });
  });

  it('asks for a choice when the name matches but the account number differs', () => {
    const planned = plan(contextWith(), { name: 'Teile Müller GmbH' });

    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.normalized).toHaveProperty('email_match');
    expect(planned.normalized).not.toHaveProperty('name_change');
  });

  it('updates silently when the name matches and the holder has no account number', () => {
    const planned = plan(contextWith({ account_number: null }), {
      name: 'teile  müller gmbh',
    });

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.entity_id).toBe('vendor-1');
    expect(planned.warnings).toEqual([]);
  });

  it('lets the account number decide over an e-mail held by another supplier', () => {
    const context = contextWith();
    context.vendorByAccountNumber.set('990001', 'vendor-2');
    context.vendorById.set('vendor-2', {
      ...stored,
      name: 'Alt KG',
      account_number: '990001',
    });
    const planned = plan(context, {});

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.entity_id).toBe('vendor-2');
    expect(planned.errors).toEqual([]);
    expect(planned.normalized).toMatchObject({
      name_change: { from: 'Alt KG', to: 'Ganz andere Firma KG' },
    });
  });

  it('shows no rename when only empty fields are filled', () => {
    const planned = plan(
      contextWith({ address_city: null }),
      { account_number: '70001', address_city: 'Graz' },
      { update_existing: true, fill_empty_only: true },
    );

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.normalized).not.toHaveProperty('name_change');
  });

  it.each(['', '[]'])(
    'treats blank cells and the brand list %o as no change',
    (supportedBrands) => {
      const planned = plan(contextWith(), {
        name: 'Teile Müller GmbH',
        account_number: '70001',
        supported_brands: supportedBrands,
      });

      expect(planned.action).toBe(ImportRowAction.SKIP);
      expect(planned.entity_id).toBe('vendor-1');
    },
  );

  const branch = (externalId: string, accountNumber: string) => ({
    external_id: externalId,
    name: 'Teile Müller GmbH',
    account_number: accountNumber,
  });

  it('updates one unnumbered holder only once when two rows share its e-mail', () => {
    const context = contextWith({ account_number: null });

    const first = plan(context, branch('L1', '70001'));
    const second = plan(context, branch('L2', '70002'), undefined, 2);

    expect(first.action).toBe(ImportRowAction.UPDATE);
    expect(second.action).toBe(ImportRowAction.CREATE);
    expect(second.entity_id).toBeNull();
    expect(second.warnings.map((w) => w.code)).toEqual([
      'VENDOR_EMAIL_IN_USE',
      'IMPORT_VENDOR_SAME_NAME',
    ]);
    expect(second.normalized).toMatchObject({
      email_match: { vendor_id: 'vendor-1', selectable: true },
    });
  });

  it.each(['number row first', 'e-mail row first'])(
    'asks for a choice when another row names the holder by supplier number (%s)',
    (order) => {
      const context = contextWith({ account_number: null });
      context.mappingByExternalId.set('L1', 'vendor-1');
      const numbered = branch('L1', '70001');
      const byEmail = branch('L2', '70002');
      claimNumberedVendors([byEmail, numbered], IDENTITY_MAPPING, context);

      const records =
        order === 'number row first'
          ? [numbered, byEmail]
          : [byEmail, numbered];
      const planned = records.map((record, index) =>
        plan(context, record, undefined, index + 1),
      );

      expect(planned[records.indexOf(numbered)]?.entity_id).toBe('vendor-1');
      expect(planned[records.indexOf(byEmail)]?.action).toBe(
        ImportRowAction.CREATE,
      );
    },
  );

  it('matches an account number regardless of case', () => {
    const context = contextWith({ account_number: null });
    context.vendorByAccountNumber.set('AB-1', 'vendor-1');

    const planned = plan(context, { account_number: 'ab-1' });

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.entity_id).toBe('vendor-1');
  });
});
