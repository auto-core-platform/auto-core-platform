import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import {
  CreateWorkshopHolidayDto,
  UpdateWorkshopHolidayDto,
} from './workshop-holiday.dto.js';

const pipe = createGlobalValidationPipe();
const run = (metatype: new () => object, body: unknown) =>
  pipe.transform(body, { type: 'body', metatype });

const HOLIDAY_NAME_LIMIT = 120;

describe.each([
  ['create', CreateWorkshopHolidayDto, { observedOn: '2026-12-24' }],
  ['update', UpdateWorkshopHolidayDto, {}],
] as const)('holiday name (%s)', (_label, dto, rest) => {
  const rejection = async (name: string) =>
    (
      (await run(dto, { ...rest, name }).catch(
        (e: unknown) => e,
      )) as BadRequestException
    ).getResponse();

  it.each(['   ', '', '\t \n'])(
    'rejects blank name %j with a code',
    async (name) => {
      expect(await rejection(name)).toEqual(
        expect.objectContaining({
          code: 'WORKSHOP_HOLIDAY_VALIDATION_FAILED',
          field_issues: [
            { field: 'name', code: 'WORKSHOP_HOLIDAY_FIELD_BLANK' },
          ],
        }),
      );
    },
  );

  it('rejects a name one character over the limit with a code, accepts the limit', async () => {
    expect(await rejection('x'.repeat(HOLIDAY_NAME_LIMIT + 1))).toEqual(
      expect.objectContaining({
        code: 'WORKSHOP_HOLIDAY_VALIDATION_FAILED',
        field_issues: [
          { field: 'name', code: 'WORKSHOP_HOLIDAY_FIELD_TOO_LONG' },
        ],
      }),
    );
    const accepted = (await run(dto, {
      ...rest,
      name: 'x'.repeat(HOLIDAY_NAME_LIMIT),
    })) as { name: string };
    expect(accepted.name).toHaveLength(HOLIDAY_NAME_LIMIT);
  });

  it('stores a name with surrounding spaces trimmed, never rejected', async () => {
    const result = (await run(dto, { ...rest, name: '  Feiertag  ' })) as {
      name: string;
    };
    expect(result.name).toBe('Feiertag');
  });
});
