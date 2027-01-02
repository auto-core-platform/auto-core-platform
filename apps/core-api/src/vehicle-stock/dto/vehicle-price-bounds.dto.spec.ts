import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateVehiclePurchaseDto } from './create-vehicle-purchase.dto.js';
import { PatchVehiclePurchaseDto } from './patch-vehicle-purchase.dto.js';
import { CreateVehicleSaleDto } from './create-vehicle-sale.dto.js';
import { PatchVehicleSaleDto } from './patch-vehicle-sale.dto.js';
import { UpsertVehicleSaleTradeInDto } from './upsert-vehicle-sale-trade-in.dto.js';

type Ctor = new () => object;

const CASES: {
  name: string;
  cls: Ctor;
  field: string;
  /** Top-level code and issue code of a missing / non-numeric price. */
  missing: { code: string; issue: string };
  invalid: { code: string; issue: string };
}[] = [
  {
    name: 'purchase price on create',
    cls: CreateVehiclePurchaseDto,
    field: 'purchase_price',
    missing: { code: 'VALIDATION_FAILED', issue: 'required' },
    invalid: { code: 'VALIDATION_FAILED', issue: 'invalid_number' },
  },
  {
    name: 'purchase price on patch',
    cls: PatchVehiclePurchaseDto,
    field: 'purchase_price',
    missing: { code: 'VALIDATION_FAILED', issue: 'required' },
    invalid: { code: 'VALIDATION_FAILED', issue: 'invalid_number' },
  },
  {
    name: 'sale price on create',
    cls: CreateVehicleSaleDto,
    field: 'sale_price',
    missing: {
      code: 'VEHICLE_SALE_PRICE_REQUIRED',
      issue: 'VEHICLE_SALE_PRICE_REQUIRED',
    },
    invalid: {
      code: 'VEHICLE_SALE_PRICE_INVALID',
      issue: 'VEHICLE_SALE_PRICE_INVALID',
    },
  },
  {
    name: 'sale price on patch',
    cls: PatchVehicleSaleDto,
    field: 'sale_price',
    missing: {
      code: 'VEHICLE_SALE_PRICE_REQUIRED',
      issue: 'VEHICLE_SALE_PRICE_REQUIRED',
    },
    invalid: {
      code: 'VEHICLE_SALE_PRICE_INVALID',
      issue: 'VEHICLE_SALE_PRICE_INVALID',
    },
  },
  {
    name: 'trade-in allowance',
    cls: UpsertVehicleSaleTradeInDto,
    field: 'allowance',
    missing: { code: 'VALIDATION_FAILED', issue: 'required' },
    invalid: { code: 'VALIDATION_FAILED', issue: 'invalid_number' },
  },
];

async function run(cls: Ctor, body: Record<string, unknown>) {
  const pipe = createGlobalValidationPipe();
  try {
    await pipe.transform(body, { type: 'body', metatype: cls });
    return null;
  } catch (error) {
    return error as BadRequestException;
  }
}

describe('vehicle price fields stay within Decimal(12,2)', () => {
  it.each(CASES)(
    'answers 400 VEHICLE_PRICE_TOO_LARGE at the field for 1e12 ($name)',
    async ({ cls, field }) => {
      const error = await run(cls, { [field]: 1e12 });
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error?.getStatus()).toBe(400);
      const response = error?.getResponse() as {
        code: string;
        field_issues: { field: string; code: string }[];
      };
      expect(response.code).toBe('VEHICLE_PRICE_TOO_LARGE');
      expect(response.field_issues).toEqual(
        expect.arrayContaining([{ field, code: 'VEHICLE_PRICE_TOO_LARGE' }]),
      );
    },
  );

  it.each(CASES)(
    'accepts the column maximum ($name)',
    async ({ cls, field }) => {
      const error = await run(cls, { [field]: 9_999_999_999.99 });
      const response = error?.getResponse() as
        { field_issues?: { field: string }[] } | undefined;
      expect(
        response?.field_issues?.map((issue) => issue.field) ?? [],
      ).not.toContain(field);
    },
  );

  it.each(CASES.filter(({ name }) => !name.includes('patch')))(
    'reports a missing price as required, never as too large ($name)',
    async ({ cls, field, missing }) => {
      const response = (await run(cls, {}))?.getResponse() as {
        code: string;
        field_issues: { field: string; code: string }[];
      };
      expect(response.code).toBe(missing.code);
      expect(response.code).not.toBe('VEHICLE_PRICE_TOO_LARGE');
      expect(response.field_issues).toEqual(
        expect.arrayContaining([{ field, code: missing.issue }]),
      );
    },
  );

  it.each(CASES.filter(({ name }) => name.includes('patch')))(
    'accepts a patch that leaves the price out ($name)',
    async ({ cls }) => {
      expect(await run(cls, {})).toBeNull();
    },
  );

  it.each(CASES)(
    'reports a non-numeric price as invalid_number ($name)',
    async ({ cls, field, invalid }) => {
      const response = (await run(cls, { [field]: 'abc' }))?.getResponse() as {
        code: string;
        field_issues: { field: string; code: string }[];
      };
      expect(response.code).toBe(invalid.code);
      expect(response.code).not.toBe('VEHICLE_PRICE_TOO_LARGE');
      expect(response.field_issues).toEqual(
        expect.arrayContaining([{ field, code: invalid.issue }]),
      );
    },
  );
});
