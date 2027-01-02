import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../common/validation.pipe.js';
import { CreateTyreMeasurementDto } from './tyre-measurement.dto.js';

const wheel = {
  position: 'FL',
  season: 'SUMMER',
  treadInnerMm: 4,
  treadMiddleMm: 4,
  treadOuterMm: 4,
};

async function validateWheels(wheels: unknown[]) {
  return validate(plainToInstance(CreateTyreMeasurementDto, { wheels }));
}

describe('tyre capture validation', () => {
  it.each([0, 0.01, 1.6, 2.01, 19.99, 20])(
    'accepts hundredth precision: %s',
    async (value) => {
      await expect(
        validateWheels([{ ...wheel, treadInnerMm: value }]),
      ).resolves.toEqual([]);
    },
  );

  it.each([1e-7, 1.2e-7, 0.001, 1.601, NaN, Infinity, '4'])(
    'rejects invalid precision without throwing: %s',
    async (value) => {
      for (const field of ['treadInnerMm', 'treadMiddleMm', 'treadOuterMm']) {
        const errors = await validateWheels([{ ...wheel, [field]: value }]);
        expect(errors).not.toHaveLength(0);
      }
    },
  );

  it('rejects null wheel entries without throwing', async () => {
    await expect(validateWheels([null])).resolves.not.toHaveLength(0);
  });

  it('rejects two tread points with 400 and accepts the middle point alone', async () => {
    const pipe = createGlobalValidationPipe();
    const transform = (body: object) =>
      pipe.transform(body, {
        type: 'body',
        metatype: CreateTyreMeasurementDto,
      });
    for (const partial of [
      { treadOuterMm: undefined },
      { treadInnerMm: undefined },
    ]) {
      await expect(
        transform({ wheels: [{ ...wheel, ...partial }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      transform({
        wheels: [
          {
            position: 'FL',
            season: 'WINTER',
            treadMiddleMm: 3.5,
            unevenWear: true,
          },
        ],
      }),
    ).resolves.toMatchObject({
      wheels: [
        {
          position: 'FL',
          treadMiddleMm: 3.5,
          unevenWear: true,
        },
      ],
    });
  });
});
