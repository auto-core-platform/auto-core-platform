import { describe, expect, it, vi } from 'vitest';
import { McpRecordReadService } from './mcp-record-read.service.js';
import {
  searchCustomersInputSchema,
  searchVehiclesInputSchema,
} from './mcp-tool-schemas.js';

/** AUT-2673: search_customers and search_vehicles share page, page_size and meta.page_size. */
function createService() {
  const customerService = {
    findAll: vi.fn().mockResolvedValue({ data: [], total: 7 }),
  };
  const vehicleService = {
    findAll: vi
      .fn()
      .mockImplementation(async (q: { page: number; pageSize: number }) => ({
        data: [],
        meta: {
          total: 7,
          page: q.page,
          pageSize: q.pageSize,
          pageCount: Math.ceil(7 / q.pageSize),
        },
      })),
  };
  const service = new McpRecordReadService(
    customerService as never,
    vehicleService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, customerService, vehicleService };
}

describe('MCP search tools paging (AUT-2673)', () => {
  it('answers search_customers and search_vehicles with the same paging fields for page_size', async () => {
    const { service } = createService();
    const input = searchCustomersInputSchema.parse({ page: 2, page_size: 3 });
    const customers = await service.searchCustomers(input);
    const vehicles = await service.searchVehicles(
      searchVehiclesInputSchema.parse({ page: 2, page_size: 3 }),
    );
    expect(customers.meta).toEqual({ total: 7, page: 2, page_size: 3 });
    expect(vehicles.meta).toMatchObject({ total: 7, page: 2, page_size: 3 });
  });

  it('keeps the deprecated camelCase pageSize input working (alias)', async () => {
    const { service, customerService, vehicleService } = createService();
    const customers = await service.searchCustomers(
      searchCustomersInputSchema.parse({ pageSize: 4 }),
    );
    const vehicles = await service.searchVehicles(
      searchVehiclesInputSchema.parse({ pageSize: 4 }),
    );
    expect(customerService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ take: 4 }),
      undefined,
    );
    expect(vehicleService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ pageSize: 4 }),
    );
    expect(customers.meta.page_size).toBe(4);
    expect(vehicles.meta).toMatchObject({
      page_size: 4,
      pageSize: 4,
      pageCount: 2,
    });
  });

  it('prefers page_size when both names are given', async () => {
    const { service } = createService();
    const customers = await service.searchCustomers(
      searchCustomersInputSchema.parse({ page_size: 5, pageSize: 9 }),
    );
    expect(customers.meta.page_size).toBe(5);
  });

  it('rejects page_size above 25', () => {
    expect(searchVehiclesInputSchema.safeParse({ page_size: 26 }).success).toBe(
      false,
    );
  });
});
