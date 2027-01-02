import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { CreateBayDto, UpdateBayDto } from '../../bay/dto/bay.dto.js';
import { CreateLaborCategoryDto } from '../../labor/dto/labor-category.dto.js';
import {
  CreateLegalEntityDto,
  CreateSiteDto,
  UpdateLegalEntityDto,
  UpdateSiteDto,
} from '../../site/dto/site.dto.js';
import { createGlobalValidationPipe } from '../validation.pipe.js';

const pipe = createGlobalValidationPipe();
const run = (metatype: new () => object, body: unknown) =>
  pipe.transform(body, { type: 'body', metatype });

type Row = [string, new () => object, string, number, Record<string, unknown>];
const ROWS: Row[] = [
  ['create bay', CreateBayDto, 'name', 60, {}],
  ['update bay', UpdateBayDto, 'name', 60, {}],
  [
    'create legal entity',
    CreateLegalEntityDto,
    'name',
    120,
    { countryIso: 'AT' },
  ],
  ['update legal entity', UpdateLegalEntityDto, 'name', 120, {}],
  [
    'create site name',
    CreateSiteDto,
    'name',
    120,
    { legalEntityId: 'le', code: 'S1' },
  ],
  [
    'create site code',
    CreateSiteDto,
    'code',
    32,
    { legalEntityId: 'le', name: 'Site' },
  ],
  ['update site', UpdateSiteDto, 'name', 120, {}],
  ['create labor category', CreateLaborCategoryDto, 'name', 120, {}],
];

describe.each(ROWS)(
  'master-data text (%s)',
  (_label, dto, field, limit, rest) => {
    const rejection = async (value: string) =>
      (
        (await run(dto, { ...rest, [field]: value }).catch(
          (e: unknown) => e,
        )) as BadRequestException
      ).getResponse();

    it.each(['   ', ''])('rejects blank %j with a code', async (value) => {
      expect(await rejection(value)).toEqual(
        expect.objectContaining({
          code: 'MASTER_DATA_VALIDATION_FAILED',
          field_issues: [{ field, code: 'MASTER_DATA_FIELD_BLANK' }],
        }),
      );
    });

    it('rejects limit + 1 with a code, accepts the limit', async () => {
      expect(await rejection('x'.repeat(limit + 1))).toEqual(
        expect.objectContaining({
          code: 'MASTER_DATA_FIELD_TOO_LONG',
          max: limit,
          field_issues: [{ field, code: 'MASTER_DATA_FIELD_TOO_LONG' }],
        }),
      );
      const ok = (await run(dto, {
        ...rest,
        [field]: 'x'.repeat(limit),
      })) as Record<string, string>;
      expect(ok[field]).toHaveLength(limit);
    });

    it('stores surrounding spaces trimmed, never rejected', async () => {
      const ok = (await run(dto, {
        ...rest,
        [field]: '  Halle-1  ',
      })) as Record<string, string>;
      expect(ok[field]).toBe('Halle-1');
    });
  },
);
