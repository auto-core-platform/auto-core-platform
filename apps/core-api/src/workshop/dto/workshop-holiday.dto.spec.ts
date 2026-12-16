import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateLocationDto } from '../../inventory/dto/create-location.dto.js';
import {
  CreateWorkshopHolidayDto,
  UpdateWorkshopHolidayDto,
} from './workshop-holiday.dto.js';

const pipe = createGlobalValidationPipe();
const run = (metatype: new () => object, body: unknown) =>
  pipe.transform(body, { type: 'body', metatype });

const holiday = { observedOn: '2026-12-24' };
const location = { code: 'L1', type: 'warehouse' };

const TRIMMED_NAME_CASES: [
  string,
  new () => object,
  Record<string, unknown>,
][] = [
  ['create holiday', CreateWorkshopHolidayDto, holiday],
  ['update holiday', UpdateWorkshopHolidayDto, {}],
  ['create location', CreateLocationDto, location],
];

describe.each(TRIMMED_NAME_CASES)(
  'trimmed master-data name (%s)',
  (_label, dto, rest) => {
    it.each(['   ', '', '\t \n'])(
      'rejects blank name %j with 400',
      async (name) => {
        const error = (await run(dto, { ...rest, name }).catch(
          (e: unknown) => e,
        )) as BadRequestException;
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error.getStatus()).toBe(400);
        expect(JSON.stringify(error.getResponse())).toContain('name');
      },
    );

    it('stores a name with surrounding spaces trimmed, never rejected', async () => {
      const result = (await run(dto, { ...rest, name: '  Feiertag  ' })) as {
        name: string;
      };
      expect(result.name).toBe('Feiertag');
    });

    it('rejects a name longer than its limit', async () => {
      const error = (await run(dto, { ...rest, name: 'x'.repeat(201) }).catch(
        (e: unknown) => e,
      )) as BadRequestException;
      expect(error.getStatus()).toBe(400);
    });
  },
);
