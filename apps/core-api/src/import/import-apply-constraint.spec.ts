import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  classifyImportApplyError,
  ImportRowGroupError,
  isTechnicalImportRowErrorCode,
  toRowApplyError,
} from './import-apply.errors.js';
import {
  CONSTRAINT_ROW_ERROR_CODES,
  readConstraintViolation,
} from './import-apply-constraint.js';

/** The shape Prisma 7 with the pg adapter throws; the e2e spec runs the same against Postgres. */
function prismaError(code: string, cause: Record<string, unknown>) {
  const adapterError = Object.assign(new Error('db'), {
    name: 'DriverAdapterError',
    cause,
  });
  return new Prisma.PrismaClientKnownRequestError('raw prisma text', {
    code,
    clientVersion: 'test',
    meta: { modelName: 'Secret', driverAdapterError: adapterError },
  });
}

const unique = (index: string, code = 'P2002') =>
  prismaError(code, {
    kind: 'UniqueConstraintViolation',
    originalCode: '23505',
    constraint: { index },
  });

const check = (name: string) =>
  prismaError('P2039', {
    kind: 'postgres',
    originalCode: '23514',
    originalMessage: `new row for relation "x" violates check constraint "${name}"`,
    detail: 'Failing row contains (Somebody Else, 4711).',
  });

const foreignKey = (index: string) =>
  prismaError('P2003', {
    kind: 'ForeignKeyConstraintViolation',
    originalCode: '23503',
    constraint: { index },
  });

describe('constraint violations of an import row', () => {
  it.each([
    [unique('vehicles_tenant_id_vin_normalized_key'), 'vin', 'DUPLICATE_VALUE'],
    [unique('catalog_items_tenant_id_sku_ci_key'), 'sku', 'DUPLICATE_VALUE'],
    [unique('labor_operations_tenant_id_code_key'), 'code', 'DUPLICATE_VALUE'],
    [
      unique('catalog_items_tenant_id_source_system_external_article_id_key'),
      'external_id',
      'DUPLICATE_VALUE',
    ],
    [
      unique('vehicle_notices_external_ref_key'),
      'external_ref',
      'DUPLICATE_VALUE',
    ],
    [unique('brands_tenant_id_name_key'), 'make', 'BRAND_CONFLICT'],
    [unique('brands_tenant_id_normalized_name_key'), 'make', 'BRAND_CONFLICT'],
    [
      foreignKey('vehicles_tenant_id_brand_id_fkey'),
      'make',
      'REFERENCE_INVALID',
    ],
    [
      check('labor_operations_fixed_price_net_check'),
      'fixed_price_net',
      'VALUE_NOT_ALLOWED',
    ],
  ])('names code and field of %#', (error, field, code) => {
    const mapping = {
      vin: 'VIN',
      sku: 'SKU',
      code: 'Code',
      make: 'Marke',
      fixed_price_net: 'Preis',
      external_id: 'Nr',
      external_ref: 'Ref',
    };

    expect(classifyImportApplyError(error)).toBe('row');
    const row = toRowApplyError(error, mapping);

    expect(row).toMatchObject({ code: `IMPORT_${code}`, field });
    expect(JSON.stringify(row)).not.toMatch(
      /prisma|_key|_fkey|_check|Secret|relation|Somebody/,
    );
  });

  it('names no field that the file does not map, and none for an unknown constraint', () => {
    expect(
      toRowApplyError(unique('vehicles_tenant_id_vin_key'), { plate: 'Kz' }),
    ).toEqual({
      code: 'IMPORT_DUPLICATE_VALUE',
      message: 'Value already used by another record',
    });
    expect(
      toRowApplyError(unique('something_new_key'), { vin: 'VIN' }),
    ).toEqual({
      code: 'IMPORT_DUPLICATE_VALUE',
      message: 'Value already used by another record',
    });
  });

  it('reads raw query and bare adapter errors too', () => {
    expect(readConstraintViolation(unique('a_key', 'P2010'))).toEqual({
      kind: 'unique',
      constraint: 'a_key',
    });
    expect(
      readConstraintViolation({
        name: 'DriverAdapterError',
        cause: { kind: 'RestrictViolation' },
      }),
    ).toEqual({ kind: 'foreign_key' });
    expect(readConstraintViolation(new Error('boom'))).toBeUndefined();
  });

  it('keeps other database errors as they were', () => {
    const notNull = prismaError('P2011', {
      kind: 'NullConstraintViolation',
      originalCode: '23502',
    });
    expect(classifyImportApplyError(notNull)).toBe('fatal');
    expect(toRowApplyError(notNull).code).toBe('IMPORT_APPLY_FAILED');
  });

  it('retries these rows on a re-apply, as the generic failure was', () => {
    expect(CONSTRAINT_ROW_ERROR_CODES).toHaveLength(4);
    expect(
      CONSTRAINT_ROW_ERROR_CODES.every(isTechnicalImportRowErrorCode),
    ).toBe(true);
  });

  it('keeps the field on the rows a group error refuses', () => {
    const own = toRowApplyError(unique('labor_operations_tenant_id_code_key'), {
      code: 'Code',
    });
    expect(toRowApplyError(new ImportRowGroupError(own, []))).toEqual(own);
  });
});
