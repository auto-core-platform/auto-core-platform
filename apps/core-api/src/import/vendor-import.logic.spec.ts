import { createHash } from 'node:crypto';
import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  normalizeVendorRow,
  planVendorDryRunRow,
  type VendorMatchContext,
} from './vendor-import.logic.js';

function emptyVendorContext(
  brands: Array<{ id: number; name: string; normalized_name: string }> = [
    { id: 1, name: 'Bosch', normalized_name: 'bosch' },
    { id: 2, name: 'ATE', normalized_name: 'ate' },
  ],
): VendorMatchContext {
  const brandByName = new Map<string, { id: number; name: string }>();
  for (const b of brands) {
    brandByName.set(b.name.toLowerCase(), { id: b.id, name: b.name });
    brandByName.set(b.normalized_name.toLowerCase(), { id: b.id, name: b.name });
  }
  return {
    mappingByExternalId: new Map(),
    vendorByAccountNumber: new Map(),
    vendorByEmail: new Map(),
    vendorById: new Map(),
    brandByName,
    externalIdSeenInFile: new Map(),
    accountNumberSeenInFile: new Map(),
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
      'incadea:pilot',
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

  it('generates deterministic sha256 placeholder email + warning when email is missing', () => {
    const context = emptyVendorContext();
    const sourceSystem = 'incadea:pilot';
    const externalId = 'V-002';
    const expectedHash = createHash('sha256')
      .update(`${sourceSystem}\n${externalId}`, 'utf8')
      .digest('hex');

    const normalized = normalizeVendorRow(
      {
        external_id: externalId,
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
      sourceSystem,
      context,
    );

    expect(normalized.issues).toEqual([]);
    expect(normalized.row?.email).toBe(`migration-${expectedHash}@example.invalid`);
    expect(normalized.row?.is_placeholder_email).toBe(true);
    expect(normalized.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: IMPORT_ERROR_CODES.VENDOR_PLACEHOLDER_EMAIL,
          field: 'email',
        }),
      ]),
    );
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
      'incadea:pilot',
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
      'incadea:pilot',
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
      'incadea:pilot',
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

  it('rejects a country that is not an ISO alpha-2 code', () => {
    const normalized = normalizeVendorRow(
      {
        external_id: 'V-009',
        name: 'X',
        account_number: '1',
        email: 'x@example.com',
        address_country: 'Austria',
      },
      IDENTITY_MAPPING,
      'incadea:pilot',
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
      'incadea:pilot',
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
      'incadea:pilot',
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
      'incadea:pilot',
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
    expect(planned.errors[0]?.code).toBe(IMPORT_ERROR_CODES.NATURAL_KEY_CONFLICT);
  });
});
