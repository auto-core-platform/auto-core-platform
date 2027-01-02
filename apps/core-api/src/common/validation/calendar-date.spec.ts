import { describe, expect, it } from 'vitest';
import { BadRequestException, type Type } from '@nestjs/common';
import { BankTransactionFilterQueryDto } from '../../bank-reconciliation/bank-reconciliation.dto.js';
import { AccountingExportReadinessQueryDto } from '../../finance/accounting-export/dto/accounting-export-readiness.dto.js';
import { PreviewAccountingExportDto } from '../../finance/accounting-export/dto/accounting-export.dto.js';
import { ReceivablesFilterQueryDto } from '../../finance/receivables/receivables.dto.js';
import { createGlobalValidationPipe } from '../validation.pipe.js';
import { isCalendarDateString } from './calendar-date.js';

const pipe = createGlobalValidationPipe();
const LEGAL_ENTITY = '3f1f7a64-6c1e-4a8e-9a57-6c1f2a3b4c5d';

async function run(metatype: Type<unknown>, body: Record<string, string>) {
  try {
    await pipe.transform(body, { type: 'query', metatype });
    return null;
  } catch (error) {
    return (error as BadRequestException).getResponse();
  }
}

describe('isCalendarDateString', () => {
  it.each(['2026-02-30', '2026-04-31', '2027-02-29', '2026-13-01', '2026-2-3'])(
    'rejects %s',
    (value) => {
      expect(isCalendarDateString(value)).toBe(false);
    },
  );

  it.each(['2028-02-29', '2026-02-28', '2026-12-31'])('accepts %s', (value) => {
    expect(isCalendarDateString(value)).toBe(true);
  });
});

describe.each([
  ['export preview', PreviewAccountingExportDto, 'dateFrom', 'dateTo'],
  ['export readiness', AccountingExportReadinessQueryDto, 'dateFrom', 'dateTo'],
] as const)('%s dates', (_name, dto, from, to) => {
  const base = {
    legalEntityId: LEGAL_ENTITY,
    [from]: '2026-01-01',
    [to]: '2026-01-31',
  };

  it.each(['2026-02-30', '2026-04-31', '2027-02-29'])(
    'rejects %s with EXPORT_INVALID_RANGE',
    async (value) => {
      expect(await run(dto, { ...base, [from]: value })).toMatchObject({
        code: 'EXPORT_INVALID_RANGE',
        field_issues: [{ field: from, code: 'DATE_INVALID' }],
      });
      expect(await run(dto, { ...base, [to]: value })).toMatchObject({
        code: 'EXPORT_INVALID_RANGE',
        field_issues: [{ field: to, code: 'DATE_INVALID' }],
      });
    },
  );

  it('keeps 29.02. in a leap year valid', async () => {
    expect(
      await run(dto, { ...base, [from]: '2028-02-29', [to]: '2028-03-31' }),
    ).toBeNull();
  });
});

describe.each([
  ['bank transactions', BankTransactionFilterQueryDto, 'dateFrom', 'dateTo'],
  ['open items', ReceivablesFilterQueryDto, 'dueFrom', 'dueTo'],
] as const)('%s date filter', (_name, dto, from, to) => {
  it.each(['2026-02-30', '2026-04-31', '2027-02-29'])(
    'rejects %s with DATE_INVALID',
    async (value) => {
      expect(await run(dto, { [from]: value })).toMatchObject({
        code: 'DATE_INVALID',
        field_issues: [{ field: from, code: 'DATE_INVALID' }],
      });
      expect(await run(dto, { [to]: value })).toMatchObject({
        code: 'DATE_INVALID',
        field_issues: [{ field: to, code: 'DATE_INVALID' }],
      });
    },
  );

  it('rejects from after to with DATE_RANGE_REVERSED on the to field', async () => {
    expect(
      await run(dto, { [from]: '2026-12-31', [to]: '2026-01-01' }),
    ).toMatchObject({
      code: 'DATE_RANGE_REVERSED',
      field_issues: [{ field: to, code: 'DATE_RANGE_REVERSED' }],
    });
  });

  it('accepts a leap day, a single day and a lone bound', async () => {
    expect(
      await run(dto, { [from]: '2028-02-29', [to]: '2028-02-29' }),
    ).toBeNull();
    expect(await run(dto, { [to]: '2026-01-01' })).toBeNull();
    expect(await run(dto, { [from]: '2026-12-31' })).toBeNull();
  });
});
