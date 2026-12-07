import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateRevenueGroupDto } from './create-revenue-group.dto.js';

async function errorsFor(taxRate: unknown): Promise<string[]> {
  const dto = plainToInstance(CreateRevenueGroupDto, {
    name: 'Reifen',
    tax_rate: taxRate,
    account_number: '4011',
  });
  const errors = await validate(dto);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('CreateRevenueGroupDto tax_rate', () => {
  it.each([0, 7, 19, 20, 20.5, 100])('accepts %s', async (rate) => {
    expect(await errorsFor(rate)).toEqual([]);
  });

  it.each([-5, 150, 205, 12345, 10.123, Number.NaN, Infinity, '20'])(
    'rejects %s with a validation error (400, never 500)',
    async (rate) => {
      expect((await errorsFor(rate)).length).toBeGreaterThan(0);
    },
  );
});
