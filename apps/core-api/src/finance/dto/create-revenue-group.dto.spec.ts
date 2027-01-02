import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { createGlobalValidationPipe } from '../../common/validation.pipe.js';
import { CreateRevenueGroupDto } from './create-revenue-group.dto.js';
import { UpdateRevenueGroupDto } from './update-revenue-group.dto.js';

async function errorsFor(taxRate: unknown): Promise<string[]> {
  const dto = plainToInstance(CreateRevenueGroupDto, {
    name: 'Reifen',
    tax_rate: taxRate,
    account_number: '4011',
  });
  const errors = await validate(dto);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('CreateRevenueGroupDto tax_rate', () => {
  it.each([0, 7, 19, 20, 20.5, 100])('accepts %s', async (rate) => {
    expect(await errorsFor(rate)).toEqual([]);
  });

  it.each([-5, 150, 205, 12345, 10.123, Number.NaN, Infinity, '20'])(
    'rejects %s with a validation error (400, never 500)',
    async (rate) => {
      expect((await errorsFor(rate)).length).toBeGreaterThan(0);
    },
  );
});

const pipe = createGlobalValidationPipe();
const transform = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: CreateRevenueGroupDto });
const valid = { name: 'Werkstatt', tax_rate: 20, account_number: '4000' };

describe('CreateRevenueGroupDto (AUT-2167)', () => {
  it('trims name and account number', async () => {
    const dto = (await transform({
      ...valid,
      name: '  Werkstatt ',
      account_number: ' 4000 ',
    })) as CreateRevenueGroupDto;
    expect(dto.name).toBe('Werkstatt');
    expect(dto.account_number).toBe('4000');
  });

  it('rejects whitespace-only values with a coded field issue per field', async () => {
    const error = await transform({
      ...valid,
      name: '   ',
      account_number: '   ',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'REVENUE_GROUP_VALIDATION_FAILED',
      field_issues: expect.arrayContaining([
        { field: 'name', code: 'REVENUE_GROUP_FIELD_BLANK' },
        { field: 'account_number', code: 'REVENUE_GROUP_FIELD_BLANK' },
      ]),
    });
  });

  it('rejects an over-long name with REVENUE_GROUP_FIELD_TOO_LONG', async () => {
    const error = await transform({ ...valid, name: 'x'.repeat(201) }).catch(
      (e: unknown) => e,
    );
    expect((error as BadRequestException).getResponse()).toMatchObject({
      field_issues: [{ field: 'name', code: 'REVENUE_GROUP_FIELD_TOO_LONG' }],
    });
  });
});

describe('UpdateRevenueGroupDto (AUT-2169)', () => {
  const update = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: UpdateRevenueGroupDto });

  it('trims name and account number', async () => {
    const dto = (await update({
      name: ' Teile ',
      account_number: ' 4010 ',
    })) as UpdateRevenueGroupDto;
    expect(dto).toMatchObject({ name: 'Teile', account_number: '4010' });
  });

  it('accepts a partial update with only is_active', async () => {
    await expect(update({ is_active: false })).resolves.toMatchObject({
      is_active: false,
    });
  });

  it.each(['name', 'account_number'])(
    'rejects a whitespace-only %s with REVENUE_GROUP_FIELD_BLANK',
    async (field) => {
      const error = await update({ [field]: '   ' }).catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        field_issues: [{ field, code: 'REVENUE_GROUP_FIELD_BLANK' }],
      });
    },
  );
});

describe('CreateRevenueGroupDto own error codes (AUT-2277)', () => {
  const issues = async (body: Record<string, unknown>) => {
    const error = await transform({ ...valid, ...body }).catch(
      (e: unknown) => e,
    );
    return (error as BadRequestException).getResponse?.();
  };

  it.each([-5, 150, 20.555, 12345, '20,5'])(
    'rejects tax_rate %s with REVENUE_GROUP_TAX_RATE_INVALID',
    async (rate) => {
      expect(await issues({ tax_rate: rate })).toMatchObject({
        code: 'REVENUE_GROUP_TAX_RATE_INVALID',
        field_issues: [
          { field: 'tax_rate', code: 'REVENUE_GROUP_TAX_RATE_INVALID' },
        ],
      });
    },
  );

  it.each(['ABC%_', 'abc-1', '1234567890', '40 10'])(
    'rejects account %s with ACCOUNTING_ACCOUNT_NUMBER_INVALID',
    async (account) => {
      expect(await issues({ account_number: account })).toMatchObject({
        code: 'REVENUE_GROUP_VALIDATION_FAILED',
        field_issues: [
          {
            field: 'account_number',
            code: 'ACCOUNTING_ACCOUNT_NUMBER_INVALID',
          },
        ],
      });
    },
  );

  it.each(['4110', '4', '123456789'])('accepts account %s', async (account) => {
    await expect(
      transform({ ...valid, account_number: account }),
    ).resolves.toMatchObject({
      account_number: account,
    });
  });

  it('rejects an invalid account on update with the same code', async () => {
    const error = await pipe
      .transform(
        { account_number: 'abc' },
        { type: 'body', metatype: UpdateRevenueGroupDto },
      )
      .catch((e: unknown) => e);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      field_issues: [
        { field: 'account_number', code: 'ACCOUNTING_ACCOUNT_NUMBER_INVALID' },
      ],
    });
  });
});
