import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VehicleSaleLineTaxDto } from './vehicle-sale-line.dto.js';

const invalid = async (tax_rule: string) =>
  (await validate(plainToInstance(VehicleSaleLineTaxDto, { tax_rule }))).map(
    (error) => error.property,
  );

describe('VehicleSaleLineTaxDto (AUT-4555)', () => {
  it('refuses the NoVA rule on the line routes and keeps the other two', async () => {
    await expect(invalid('NOVA')).resolves.toEqual(['tax_rule']);
    await expect(invalid('STANDARD')).resolves.toEqual([]);
    await expect(invalid('PASS_THROUGH')).resolves.toEqual([]);
  });
});
