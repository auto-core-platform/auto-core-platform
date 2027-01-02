import { describe, expect, it } from 'vitest';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCustomerDto } from './create-customer.dto.js';
import { UpdateCustomerDto } from './update-customer.dto.js';

const CREATE_BASE = { first_name: 'Max', last_name: 'Muster' };

async function failingProperties(
  dto: ClassConstructor<object>,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body));
  return errors.map((error) => error.property);
}

describe('customer payment terms on the customer DTOs (AUT-1170)', () => {
  it.each([
    ['negative days', { payment_terms_days: -1 }],
    ['non-integer days', { payment_terms_days: 14.5 }],
    ['days above the bound', { payment_terms_days: 366 }],
    ['text days', { payment_terms_days: 'vierzehn' }],
    ['over-long text', { payment_terms_text: 'x'.repeat(1001) }],
  ])('rejects %s on create and update', async (_name, body) => {
    const property = Object.keys(body)[0];
    expect(
      await failingProperties(CreateCustomerDto, { ...CREATE_BASE, ...body }),
    ).toEqual([property]);
    expect(await failingProperties(UpdateCustomerDto, body)).toEqual([
      property,
    ]);
  });

  it('accepts 0 days, the upper bound, text and null to clear', async () => {
    for (const body of [
      { payment_terms_days: 0 },
      { payment_terms_days: 365, payment_terms_text: 'Netto 365 Tage' },
      { payment_terms_days: null, payment_terms_text: null },
    ]) {
      expect(await failingProperties(UpdateCustomerDto, body)).toEqual([]);
    }
  });

  it('turns blank text into null', () => {
    const dto = plainToInstance(UpdateCustomerDto, {
      payment_terms_text: '   ',
    });
    expect(dto.payment_terms_text).toBeNull();
  });
});
