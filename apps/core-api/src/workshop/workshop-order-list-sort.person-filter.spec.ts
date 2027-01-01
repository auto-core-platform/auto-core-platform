import { WorkshopOrderListService } from './workshop-order-list.service.js';
import { buildPersonWhere } from './workshop-order-list-sort.js';

describe('buildPersonWhere (AUT-4906)', () => {
  it.each(['mechanic_id', 'service_advisor_id'] as const)(
    'filters %s by person and by "none"',
    (column) => {
      expect(buildPersonWhere(column, 'emp-1,none')).toEqual({
        OR: [{ [column]: { in: ['emp-1'] } }, { [column]: null }],
      });
    },
  );

  it('matches nothing when "me" has no employee', () => {
    expect(buildPersonWhere('service_advisor_id', 'me')).toEqual({
      id: { in: [] },
    });
  });
});

describe('WorkshopOrderListService service adviser filter (AUT-4906)', () => {
  it('resolves "me" before the snapshot read', async () => {
    const calls: string[] = [];
    const service = new WorkshopOrderListService(
      {
        read: jest.fn(() => {
          calls.push('snapshot');
          return Promise.resolve({ count: 0 });
        }),
      } as never,
      {
        employee: {
          findFirst: jest.fn(() => {
            calls.push('employee');
            return Promise.resolve({ id: 'emp-1' });
          }),
        },
      } as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ userId: 'u-1', email: 'eva@example.com' }),
      } as never,
    );

    await service.cappedListCount({ serviceAdvisorIds: 'me' }, 'context');

    expect(calls).toEqual(['employee', 'snapshot']);
  });
});
