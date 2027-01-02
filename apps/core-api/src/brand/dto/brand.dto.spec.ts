import { describe, expect, it } from 'vitest';
import { type ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateBrandDto, UpdateBrandDto } from './brand.dto.js';

const CREATE_BASE = { isVehicleMake: true, isPartManufacturer: false };

async function failingProperties(
  dto: ClassConstructor<object>,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body));
  return errors.map((error) => error.property);
}

describe('brand DTO name validation (AUT-1231)', () => {
  it.each([
    ['null', null],
    ['empty string', ''],
    ['whitespace only', '   '],
    ['non-string', 42],
    ['over-long name', 'x'.repeat(121)],
  ])('rejects %s on update', async (_label, name) => {
    expect(await failingProperties(UpdateBrandDto, { name })).toEqual(['name']);
  });

  it.each([
    ['null', null],
    ['empty string', ''],
    ['whitespace only', '   '],
    ['over-long name', 'x'.repeat(121)],
  ])('rejects %s on create', async (_label, name) => {
    expect(
      await failingProperties(CreateBrandDto, { ...CREATE_BASE, name }),
    ).toEqual(['name']);
  });

  it('accepts an update without name (e.g. logoUrl only)', async () => {
    expect(
      await failingProperties(UpdateBrandDto, {
        logoUrl: 'https://example.com/logo.png',
      }),
    ).toEqual([]);
  });

  it('trims leading and trailing whitespace on create and update', () => {
    expect(
      plainToInstance(CreateBrandDto, { ...CREATE_BASE, name: '  Toyota ' })
        .name,
    ).toBe('Toyota');
    expect(plainToInstance(UpdateBrandDto, { name: ' BMW  ' }).name).toBe(
      'BMW',
    );
  });
});
