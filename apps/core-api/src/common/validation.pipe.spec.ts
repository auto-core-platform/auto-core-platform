import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MaxVehiclePrice,
  SalePriceNumber,
} from '../vehicle-stock/dto/vehicle-price-limit.js';
import { CreateWorkshopOrderDto } from '../workshop/dto/create-workshop-order.dto.js';
import { UpdateWorkshopOrderDto } from '../workshop/dto/update-workshop-order.dto.js';
import { IsInt32 } from './decorators/is-int32.decorator.js';
import { createGlobalValidationPipe } from './validation.pipe.js';

const coded = (code: string) => ({ summary: code, code });

class RowDto {
  @IsNumber()
  @Min(1, { context: coded('ROW_QTY_INVALID') })
  qty!: number;
}

class NestedDto {
  @IsString()
  label!: string;

  @ValidateNested()
  @Type(() => RowDto)
  row!: RowDto;

  @ValidateNested({ each: true })
  @Type(() => RowDto)
  rows!: RowDto[];
}

const pipe = createGlobalValidationPipe();
const run = async (body: unknown) =>
  (
    (await pipe
      .transform(body, { type: 'body', metatype: NestedDto })
      .catch((e: unknown) => e)) as BadRequestException
  ).getResponse();

describe('global validation pipe: nested coded issues', () => {
  it('names a dotted path and the 1-based array position', async () => {
    expect(
      await run({
        label: 'x',
        row: { qty: 1 },
        rows: [{ qty: 1 }, { qty: 0 }],
      }),
    ).toMatchObject({
      code: 'ROW_QTY_INVALID',
      line: '2',
      field_issues: [{ field: 'rows.1.qty', code: 'ROW_QTY_INVALID' }],
    });
  });

  it('omits line for a nested object that is not in an array', async () => {
    const body = await run({ label: 'x', row: { qty: 0 }, rows: [] });
    expect(body).toMatchObject({
      code: 'ROW_QTY_INVALID',
      field_issues: [{ field: 'row.qty', code: 'ROW_QTY_INVALID' }],
    });
    expect(body).not.toHaveProperty('line');
  });

  it('lists every invalid position in field_issues, line names the first', async () => {
    expect(
      await run({
        label: 'x',
        row: { qty: 1 },
        rows: [{ qty: 0 }, { qty: 0 }],
      }),
    ).toMatchObject({
      line: '1',
      field_issues: [
        { field: 'rows.0.qty', code: 'ROW_QTY_INVALID' },
        { field: 'rows.1.qty', code: 'ROW_QTY_INVALID' },
      ],
    });
  });

  it('reports an uncoded failure as a generic issue instead of raw validator text', async () => {
    const body = await run({ label: 'x', row: { qty: 1 }, rows: 'nope' });
    expect(body).toMatchObject({
      code: 'VALIDATION_FAILED',
      field_issues: [{ field: 'rows', code: 'invalid_list' }],
    });
  });
});

describe('global validation pipe: generic field issues (AUT-2477)', () => {
  class PlainDto {
    @IsString()
    @MaxLength(120)
    name!: string;

    @IsOptional()
    @IsEmail()
    email?: string;

    @IsOptional()
    @IsISO8601()
    startsAt?: string;

    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(100)
    level?: number;
  }

  const plain = async (body: unknown) =>
    (
      (await pipe
        .transform(body, { type: 'body', metatype: PlainDto })
        .catch((e: unknown) => e)) as BadRequestException
    ).getResponse() as {
      code: string;
      message: string;
      field_issues: { field: string; code: string }[];
    };

  it('reports a missing field as required, never as too long', async () => {
    const body = await plain({});
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.field_issues).toEqual([{ field: 'name', code: 'required' }]);
    expect(JSON.stringify(body)).not.toMatch(/shorter|must be|should not/);
  });

  it('lists an invalid e-mail with its own issue', async () => {
    const body = await plain({ name: 'x', email: 'kein-email' });
    expect(body.field_issues).toEqual([
      { field: 'email', code: 'invalid_email' },
    ]);
  });

  it('names an unknown property', async () => {
    const body = await plain({ name: 'x', foo: 1 });
    expect(body.field_issues).toEqual([
      {
        field: 'foo',
        code: 'unknown_property',
      },
    ]);
  });

  it('lists every invalid field once, with a date issue on the date field', async () => {
    const body = await plain({
      name: 'x'.repeat(121),
      email: 'a',
      startsAt: 'morgen',
      level: 101,
    });
    expect(body.field_issues.map((i) => [i.field, i.code])).toEqual([
      ['name', 'too_long'],
      ['email', 'invalid_email'],
      ['startsAt', 'invalid_date'],
      ['level', 'too_large'],
    ]);
  });

  it('reports a missing numeric value as required only, not as a range error', async () => {
    class NumDto {
      @IsInt()
      @Min(0)
      @Max(100)
      level!: number;
    }
    const error = (await pipe
      .transform({}, { type: 'body', metatype: NumDto })
      .catch((e: unknown) => e)) as BadRequestException;
    expect(error.getResponse()).toMatchObject({
      field_issues: [{ field: 'level', code: 'required' }],
    });
  });
});

describe('per-constraint codes and date/range fields (AUT-2477)', () => {
  class SalePriceDto {
    @Type(() => Number)
    @SalePriceNumber()
    @Min(0.01)
    @MaxVehiclePrice()
    sale_price!: number;
  }
  class WindowDto {
    @IsOptional()
    @IsISO8601({ strict: true })
    scheduledStartAt?: string;
    @IsOptional()
    @IsISO8601({ strict: true })
    scheduledEndAt?: string;
  }
  const pipe = createGlobalValidationPipe();
  const refuse = async (metatype: new () => object, body: unknown) => {
    try {
      await pipe.transform(body, { type: 'body', metatype });
    } catch (error) {
      return (error as BadRequestException).getResponse() as Record<
        string,
        unknown
      >;
    }
    throw new Error('expected a refusal');
  };

  it.each([
    [{}, 'VEHICLE_SALE_PRICE_REQUIRED'],
    [{ sale_price: 'abc' }, 'VEHICLE_SALE_PRICE_INVALID'],
    [{ sale_price: 1e12 }, 'VEHICLE_PRICE_TOO_LARGE'],
  ])(
    'answers %j with %s, never "too large" for missing/abc',
    async (body, code) => {
      const answer = await refuse(SalePriceDto, body);
      expect(answer.code).toBe(code);
      expect(answer.field_issues).toEqual([{ field: 'sale_price', code }]);
    },
  );

  it.each([
    ['CreateWorkshopOrderDto', CreateWorkshopOrderDto],
    ['UpdateWorkshopOrderDto', UpdateWorkshopOrderDto],
  ])(
    'flags scheduledStartAt "morgen" on the real %s, not on the end',
    async (_n, dto) => {
      const answer = await refuse(dto, {
        vehicleId: '0b6b3f1e-5c2a-4f6e-9c3a-6a1d3f8f2b11',
        scheduledStartAt: 'morgen',
        scheduledEndAt: '2026-12-20T10:00:00.000Z',
      });
      expect(answer.field_issues).toContainEqual({
        field: 'scheduledStartAt',
        code: 'invalid_date',
      });
      expect(
        (answer.field_issues as { field: string }[]).map((i) => i.field),
      ).not.toContain('scheduledEndAt');
    },
  );

  it('reports an unparsable start on the start field only', async () => {
    const answer = await refuse(WindowDto, { scheduledStartAt: 'morgen' });
    expect(answer.code).toBe('VALIDATION_FAILED');
    expect(answer.field_issues).toEqual([
      { field: 'scheduledStartAt', code: 'invalid_date' },
    ]);
  });
});

describe('global validation pipe: range params and trimming', () => {
  class RangeDto {
    @IsInt32(1, 120)
    awMinutes!: number;
  }
  class SecretDto {
    @IsString()
    @MaxLength(100)
    password!: string;
  }
  const call = (metatype: new () => object, body: unknown) =>
    pipe.transform(body, { type: 'body', metatype });

  it('returns VALUE_OUT_OF_RANGE with min and max for the client message', async () => {
    const error = (await call(RangeDto, { awMinutes: 121 }).catch(
      (e: unknown) => e,
    )) as BadRequestException;
    expect(error.getResponse()).toEqual(
      expect.objectContaining({
        code: 'VALUE_OUT_OF_RANGE',
        min: 1,
        max: 120,
        field_issues: [{ field: 'awMinutes', code: 'VALUE_OUT_OF_RANGE' }],
      }),
    );
  });

  it('does not trim password or secret fields (no global trimming)', async () => {
    const result = (await call(SecretDto, {
      password: '  keep me  ',
    })) as SecretDto;
    expect(result.password).toBe('  keep me  ');
  });
});
