import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ConfirmBankTransactionDto } from '../bank-reconciliation/bank-matching.dto.js';
import { CreateRevenueGroupDto } from '../finance/dto/create-revenue-group.dto.js';
import { ListReceivablesQueryDto } from '../finance/receivables/receivables.dto.js';
import { CreateSiteOpeningHourDto } from '../site/dto/site.dto.js';
import { createGlobalValidationPipe } from './validation.pipe.js';

const pipe = createGlobalValidationPipe();

async function refusal(metatype: new () => object, body: unknown) {
  try {
    await pipe.transform(body, { type: 'body', metatype });
  } catch (error) {
    return (error as BadRequestException).getResponse() as {
      code: string;
      message: string;
      field_issues: { field: string; code: string }[];
    };
  }
  throw new Error('expected a refusal');
}

/** AUT-2477 R11/R12: DTO answers carry a field and a language-neutral code, never validator or regex text. */
describe('validator answers of bank, receivables, revenue group and site DTOs (AUT-2477)', () => {
  it('names the allocation amount "1.234" at its field without regex text', async () => {
    const answer = await refusal(ConfirmBankTransactionDto, {
      expectedVersion: 1,
      allocations: [
        { invoiceId: '0b6b3f1e-5c2a-4f6e-9c3a-6a1d3f8f2b11', amount: '1.234' },
      ],
    });
    expect(answer.code).toBe('VALIDATION_FAILED');
    expect(answer.field_issues).toEqual([
      { field: 'allocations.0.amount', code: 'invalid_format' },
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/regular expression|\^\(/);
  });

  it('flags minOutstanding -5 at the field', async () => {
    const answer = await refusal(ListReceivablesQueryDto, {
      minOutstanding: '-5',
    });
    expect(answer.field_issues).toEqual([
      { field: 'minOutstanding', code: 'invalid_format' },
    ]);
    expect(answer.message).toBe('Validation failed');
  });

  it('lists one issue per required revenue-group field for an empty body', async () => {
    const answer = await refusal(CreateRevenueGroupDto, {});
    const fields = answer.field_issues.map((issue) => issue.field);
    expect(new Set(fields).size).toBe(fields.length);
    expect(fields).toEqual(
      expect.arrayContaining(['name', 'tax_rate', 'account_number']),
    );
    expect(answer.field_issues).toContainEqual({
      field: 'tax_rate',
      code: 'REVENUE_GROUP_TAX_RATE_INVALID',
    });
    expect(JSON.stringify(answer)).not.toMatch(/must not be greater/);
  });

  it('flags the time "25:00" without regex text', async () => {
    const answer = await refusal(CreateSiteOpeningHourDto, {
      weekday: 1,
      isClosed: false,
      openTime: '25:00',
      closeTime: '17:00',
    });
    expect(answer.field_issues).toEqual([
      { field: 'openTime', code: 'invalid_format' },
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/regular expression/);
  });
});
