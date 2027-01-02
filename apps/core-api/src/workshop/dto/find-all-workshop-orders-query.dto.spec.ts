import { describe, expect, it } from 'vitest';
import {
  dtoRejection as rejection,
  runDto as check,
} from '../../common/validation/dto-pipe.spec.support.js';
import {
  FindAllWorkshopOrdersQueryDto,
  WorkshopOrdersCappedCountQueryDto,
} from './find-all-workshop-orders-query.dto.js';

describe('workshop order list statuses filter (AUT-2504)', () => {
  it.each([
    ['list', FindAllWorkshopOrdersQueryDto],
    ['capped count', WorkshopOrdersCappedCountQueryDto],
  ])('%s: unknown status is LIST_STATUS_INVALID', async (_name, dto) => {
    const response = await rejection(
      dto,
      { statuses: 'COMPLETED,FOO' },
      'query',
    );
    expect(response).toMatchObject({
      code: 'LIST_STATUS_INVALID',
      field_issues: [{ field: 'statuses', code: 'LIST_STATUS_INVALID' }],
    });
  });

  it('accepts known statuses with customerId', async () => {
    const customerId = '550e8400-e29b-41d4-a716-446655440000';
    const parsed = await check(
      FindAllWorkshopOrdersQueryDto,
      { statuses: 'COMPLETED,INVOICED', customerId },
      'query',
    );
    expect(parsed).toMatchObject({
      statuses: 'COMPLETED,INVOICED',
      customerId,
    });
  });
});

describe('workshop order list service adviser filter (AUT-4906)', () => {
  const id = '550e8400-e29b-41d4-a716-446655440000';

  it.each([id, 'me', 'none', `me,none,${id}`])('accepts %s', async (value) => {
    await expect(
      check(
        FindAllWorkshopOrdersQueryDto,
        { serviceAdvisorIds: value },
        'query',
      ),
    ).resolves.toMatchObject({ serviceAdvisorIds: value });
  });

  it.each([
    { serviceAdvisorIds: 'eva' },
    { serviceAdvisorIds: 'me,' },
    { mechanicIds: 'me' },
  ])('refuses %j', async (query) => {
    await expect(
      check(FindAllWorkshopOrdersQueryDto, query, 'query'),
    ).rejects.toMatchObject({ status: 400 });
  });
});
