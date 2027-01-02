import { describe, expect, it } from 'vitest';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateCatalogProviderSettingsDto } from './catalog-provider-settings.dto.js';

async function errorFields(body: Record<string, unknown>) {
  const dto = plainToInstance(UpdateCatalogProviderSettingsDto, body);
  return (await validate(dto)).map((e) => e.property);
}

describe('UpdateCatalogProviderSettingsDto adapter ids (AUT-2603)', () => {
  it('accepts known-looking ids, empty string and null', async () => {
    expect(
      await errorFields({
        defaultIdentityAdapterId: '',
        defaultPartsAftermarketAdapterId: null,
        defaultLaborAftermarketAdapterId: 'sandbox-aftermarket-labor',
      }),
    ).toEqual([]);
  });

  it.each([
    ['unallowed characters', 'sandbox adapter<script>'],
    ['upper case', 'Sandbox-Parts'],
    ['too long', 'a'.repeat(65)],
  ])('rejects an id with %s in the DTO', async (_name, value) => {
    expect(
      await errorFields({ defaultPartsAftermarketAdapterId: value }),
    ).toEqual(['defaultPartsAftermarketAdapterId']);
  });
});
