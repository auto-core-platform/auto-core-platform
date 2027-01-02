import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateLaborPackageDto } from './labor-package.dto.js';

async function failingProperties(body: Record<string, unknown>) {
  const errors = await validate(plainToInstance(CreateLaborPackageDto, body));
  return errors.map((error) => error.property);
}

const BASE = { code: 'ZZACC', name: 'zz acc' };

describe('CreateLaborPackageDto version', () => {
  it('rejects a missing version with a field error instead of reaching the service', async () => {
    expect(await failingProperties(BASE)).toEqual(['version']);
  });

  it('rejects a null version', async () => {
    expect(await failingProperties({ ...BASE, version: null })).toEqual([
      'version',
    ]);
  });

  it('accepts a complete version', async () => {
    expect(
      await failingProperties({
        ...BASE,
        version: {
          validFrom: '2026-01-01',
          items: [{ type: 'LABOR', laborOperationCode: 'OP', quantity: 1 }],
        },
      }),
    ).toEqual([]);
  });
});
