import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PatchVehicleStockDto } from './patch-vehicle-stock.dto.js';

async function errorFields(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(PatchVehicleStockDto, body));
  return errors.map((error) => error.property);
}

describe('PatchVehicleStockDto reservation fields', () => {
  it.each([
    { name: 'an impossible calendar date', body: { reserved_until: '2026-13-45' }, field: 'reserved_until' },
    { name: 'a deposit beyond the column', body: { reservation_deposit: 1e12 }, field: 'reservation_deposit' },
    { name: 'a negative deposit', body: { reservation_deposit: -1 }, field: 'reservation_deposit' },
    { name: 'a note over 500 characters', body: { reservation_note: 'x'.repeat(501) }, field: 'reservation_note' },
  ])('rejects $name with a validation error', async ({ body, field }) => {
    expect(await errorFields(body)).toEqual([field]);
  });

  it('accepts a real date, a deposit with cents and cleared values', async () => {
    expect(
      await errorFields({
        reserved_until: '2026-12-12',
        reservation_deposit: 250.5,
        reservation_note: null,
      }),
    ).toEqual([]);
    expect(await errorFields({ reserved_until: null, reservation_deposit: null })).toEqual([]);
  });
});
