import { CustomerController } from './customer.controller.js';
import type { CustomerService } from './customer.service.js';
import type { CustomerListService } from './customer-list.service.js';
import type { FindAllCustomersQueryDto } from './dto/find-all-customers-query.dto.js';

describe('CustomerController offset list pagination (AUT-1581)', () => {
  const findAll = jest.fn();
  const assertNoOffsetCustomFieldFilters = jest.fn();
  let controller: CustomerController;

  beforeEach(() => {
    jest.resetAllMocks();
    findAll.mockResolvedValue({ data: [], total: 60 });
    assertNoOffsetCustomFieldFilters.mockResolvedValue(undefined);
    controller = new CustomerController(
      { findAll } as unknown as CustomerService,
      { assertNoOffsetCustomFieldFilters } as unknown as CustomerListService,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  const list = (query: Partial<FindAllCustomersQueryDto>) =>
    controller.findAll(query);

  it.each([undefined, 'all', 'true'] as const)(
    'caps GET /customers without paging params at 25 (restricted=%s)',
    async (restricted) => {
      const result = await list({ restricted });

      expect(findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 0,
          take: 25,
          orderBy: [
            { company_name: 'asc' },
            { last_name: 'asc' },
            { id: 'asc' },
          ],
        }),
        undefined,
        restricted,
        false,
      );
      expect(result).toMatchObject({
        meta: { page: 1, pageSize: 25, total: 60, pageCount: 3 },
      });
    },
  );

  it('caps pageSize=500 at 100', async () => {
    const result = await list({ pageSize: '500' });

    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 100 }),
      undefined,
      undefined,
      false,
    );
    expect(result).toMatchObject({
      meta: { page: 1, pageSize: 100, pageCount: 1 },
    });
  });

  it('keeps an explicit sortField without the default order', async () => {
    await list({ sortField: 'email', sortDirection: 'desc' });

    expect(findAll.mock.calls[0][0].orderBy).toEqual([{ email: 'desc' }]);
  });

  it('reports the requested page', async () => {
    const result = await list({ page: '2', pageSize: '10' });

    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 }),
      undefined,
      undefined,
      false,
    );
    expect(result).toMatchObject({
      meta: { page: 2, pageSize: 10, pageCount: 6 },
    });
  });
});
