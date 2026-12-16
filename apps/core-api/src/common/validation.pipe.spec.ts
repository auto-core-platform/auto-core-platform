import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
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

  it('keeps the plain 400 when no constraint carries a code', async () => {
    const body = await run({ label: 'x', row: { qty: 1 }, rows: 'nope' });
    expect(body).not.toHaveProperty('field_issues');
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
