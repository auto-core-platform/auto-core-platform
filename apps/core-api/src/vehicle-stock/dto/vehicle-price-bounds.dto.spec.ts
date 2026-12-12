import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVehiclePurchaseDto } from './create-vehicle-purchase.dto.js';
import { PatchVehiclePurchaseDto } from './patch-vehicle-purchase.dto.js';
import { CreateVehicleSaleDto } from './create-vehicle-sale.dto.js';
import { PatchVehicleSaleDto } from './patch-vehicle-sale.dto.js';
import { UpsertVehicleSaleTradeInDto } from './upsert-vehicle-sale-trade-in.dto.js';

type Ctor<T extends object> = new () => T;

async function fieldsWithErrors<T extends object>(cls: Ctor<T>, body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(cls, body));
  return errors.map((error) => error.property);
}

describe('vehicle price fields stay within Decimal(12,2)', () => {
  it.each([
    { name: 'purchase price on create', cls: CreateVehiclePurchaseDto, field: 'purchase_price' },
    { name: 'purchase price on patch', cls: PatchVehiclePurchaseDto, field: 'purchase_price' },
    { name: 'sale price on create', cls: CreateVehicleSaleDto, field: 'sale_price' },
    { name: 'sale price on patch', cls: PatchVehicleSaleDto, field: 'sale_price' },
    { name: 'trade-in allowance', cls: UpsertVehicleSaleTradeInDto, field: 'allowance' },
  ])('rejects 1e12 for $name with a field-level error', async ({ cls, field }) => {
    expect(await fieldsWithErrors(cls as Ctor<object>, { [field]: 1e12 })).toContain(field);
  });

  it.each([
    { cls: CreateVehiclePurchaseDto, field: 'purchase_price' },
    { cls: PatchVehiclePurchaseDto, field: 'purchase_price' },
    { cls: CreateVehicleSaleDto, field: 'sale_price' },
    { cls: PatchVehicleSaleDto, field: 'sale_price' },
    { cls: UpsertVehicleSaleTradeInDto, field: 'allowance' },
  ])('accepts the column maximum for $field', async ({ cls, field }) => {
    expect(await fieldsWithErrors(cls as Ctor<object>, { [field]: 9_999_999_999.99 })).not.toContain(field);
  });
});
