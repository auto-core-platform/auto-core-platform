import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateLocationDto } from './create-location.dto.js';
import { UpdateLocationDto } from './update-location.dto.js';

const pipe = createGlobalValidationPipe();
const create = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: CreateLocationDto });
const update = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: UpdateLocationDto });
const valid = { name: 'Hauptlager', code: 'WH-001', type: 'warehouse' };

describe('CreateLocationDto (AUT-2162)', () => {
  it('trims name and code', async () => {
    await expect(
      create({ ...valid, name: '  Lager ', code: ' L-1 ' }),
    ).resolves.toMatchObject({ name: 'Lager', code: 'L-1' });
  });

  it('upper-cases the code (AUT-2565)', async () => {
    await expect(
      create({ ...valid, code: 'vie-bin-01' }),
    ).resolves.toMatchObject({ code: 'VIE-BIN-01' });
  });

  it.each(['ä!', 'A B', 'qa24 r8 fach 3 ä!', 'A_1'])(
    'rejects code %j with LOCATION_CODE_INVALID_CHARS (AUT-2565)',
    async (code) => {
      const error = await create({ ...valid, code }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'LOCATION_VALIDATION_FAILED',
        field_issues: [{ field: 'code', code: 'LOCATION_CODE_INVALID_CHARS' }],
      });
    },
  );

  it.each(['name', 'code'])(
    'rejects a whitespace-only %s with LOCATION_FIELD_BLANK for that field only',
    async (field) => {
      const error = await create({ ...valid, [field]: '   ' }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'LOCATION_VALIDATION_FAILED',
        field_issues: [{ field, code: 'LOCATION_FIELD_BLANK' }],
      });
    },
  );

  it('rejects an over-long code with LOCATION_FIELD_TOO_LONG', async () => {
    const error = await create({ ...valid, code: 'x'.repeat(51) }).catch(
      (e: unknown) => e,
    );
    expect((error as BadRequestException).getResponse()).toMatchObject({
      field_issues: [{ field: 'code', code: 'LOCATION_FIELD_TOO_LONG' }],
    });
  });
});

describe('UpdateLocationDto (AUT-2162)', () => {
  it('accepts a partial update with only isActive', async () => {
    await expect(update({ isActive: false })).resolves.toMatchObject({
      isActive: false,
    });
  });

  it.each(['name', 'code'])(
    'rejects a whitespace-only %s with LOCATION_FIELD_BLANK',
    async (field) => {
      const error = await update({ [field]: '   ' }).catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        field_issues: [{ field, code: 'LOCATION_FIELD_BLANK' }],
      });
    },
  );
});
