import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { validationExceptionFactory } from '../../common/validation.pipe.js';
import { ListWorkshopEstimatesQueryDto } from './list-workshop-estimates-query.dto.js';

async function failing(query: Record<string, unknown>) {
  const errors = await validate(
    plainToInstance(ListWorkshopEstimatesQueryDto, query),
  );
  return errors.map((error) => error.property).sort();
}

describe('ListWorkshopEstimatesQueryDto', () => {
  it('accepts no filter, and the filters of the MCP tool', async () => {
    expect(await failing({})).toEqual([]);
    expect(
      await failing({
        customerId: '00000000-0000-4000-8000-000000000001',
        orderId: '00000000-0000-4000-8000-000000000002',
        status: 'SENT',
        sentFrom: '2026-10-01',
        sentTo: '2026-10-31',
        pageSize: '100',
        cursor: 'abc',
      }),
    ).toEqual([]);
  });

  it('takes several statuses as a comma list or a repeated param', async () => {
    expect(await failing({ status: 'SENT,APPROVED' })).toEqual([]);
    expect(await failing({ status: ['SENT', 'APPROVED'] })).toEqual([]);
    expect(await failing({ status: 'SENT,WAITING' })).toEqual(['status']);
  });

  it('passes pageSize on as text; resolveListLimit answers INVALID_PAGINATION and caps at 100 (AUT-2619)', async () => {
    expect(await failing({ pageSize: '100' })).toEqual([]);
    expect(await failing({ pageSize: '500' })).toEqual([]);
    expect(await failing({ pageSize: 'many' })).toEqual([]);
  });

  it('needs both ends of the sent range, as dates, and names only the wrong field', async () => {
    expect(await failing({ sentFrom: '2026-10-01' })).toEqual(['sentTo']);
    expect(await failing({ sentTo: '2026-10-31' })).toEqual(['sentFrom']);
    expect(
      await failing({ sentFrom: '1.10.2026', sentTo: '2026-10-31' }),
    ).toEqual(['sentFrom']);
  });

  it('refuses a range that ends before it starts and days that do not exist', async () => {
    expect(
      await failing({ sentFrom: '2026-10-31', sentTo: '2026-10-01' }),
    ).toEqual(['sentTo']);
    expect(
      await failing({ sentFrom: '2026-13-45', sentTo: '2026-10-31' }),
    ).toEqual(['sentFrom']);
    expect(
      await failing({ sentFrom: '2026-02-30', sentTo: '2026-03-01' }),
    ).toEqual(['sentFrom']);
    expect(
      await failing({ sentFrom: '2026-10-05', sentTo: '2026-10-05' }),
    ).toEqual([]);
  });

  it('WHEN sentFrom=morgen THEN one SENT_RANGE_INVALID issue names sentFrom (AUT-2538)', async () => {
    const errors = await validate(
      plainToInstance(ListWorkshopEstimatesQueryDto, {
        sentFrom: 'morgen',
        sentTo: '2026-10-31',
      }),
    );
    const response = validationExceptionFactory(errors).getResponse() as {
      code: string;
      field_issues: { field: string; code: string }[];
    };
    expect(response.code).toBe('SENT_RANGE_INVALID');
    expect(response.field_issues).toEqual([
      { field: 'sentFrom', code: 'DATE_INVALID' },
    ]);
  });

  it('refuses an unknown status and ids that are not UUIDs', async () => {
    expect(
      await failing({ status: 'WAITING', customerId: '1', orderId: 'x' }),
    ).toEqual(['customerId', 'orderId', 'status']);
  });
});
