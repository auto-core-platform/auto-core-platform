import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { fetchKeysetListPage } from '../common/list-cursor/index.js';
import {
  WORKSHOP_ORDER_CURSOR_ENDPOINT,
  resolveWorkshopOrderCursorSort,
  workshopOrderListFilterContext,
} from './workshop-order-list-cursor.js';

const TENANT_ID = '00000000-0000-4000-8000-000000000001';
const SITE_ID = '00000000-0000-4000-8000-000000000002';
const ORDER_1_ID = '00000000-0000-4000-8000-000000000011';
const ORDER_2_ID = '00000000-0000-4000-8000-000000000012';
const VEHICLE_A_ID = '00000000-0000-4000-8000-000000000021';
const VEHICLE_B_ID = '00000000-0000-4000-8000-000000000022';

describe('workshopOrderListFilterContext', () => {
  it('differs for another service adviser (AUT-4906)', () => {
    expect(
      workshopOrderListFilterContext({ serviceAdvisorIds: 'none' }),
    ).not.toEqual(workshopOrderListFilterContext({}));
  });

  // Regression: cursor filter hash omitting vehicleId allows paging across vehicles (AUT-1127).
  it('rejects page 2 with 400 when cursor was issued for a different vehicleId', async () => {
    const sort = resolveWorkshopOrderCursorSort('createdAt', 'desc');
    const createdAt = new Date('2026-06-01T10:00:00.000Z');
    const makeRows = () => [
      { id: ORDER_1_ID, createdAt },
      { id: ORDER_2_ID, createdAt },
    ];

    const page1 = await fetchKeysetListPage(
      {
        endpoint: WORKSHOP_ORDER_CURSOR_ENDPOINT,
        tenantId: TENANT_ID,
        siteId: SITE_ID,
        scopeContextDigest: 'digest-1',
        filterHashInput: workshopOrderListFilterContext({
          vehicleId: VEHICLE_A_ID,
        }),
        sortField: sort.field,
        sortDirection: sort.direction,
        sortConfig: sort.config,
        limit: 1,
        baseWhere: { tenant_id: TENANT_ID, site_id: SITE_ID },
      },
      {
        findMany: async () => makeRows(),
        mapRow: (row) => row,
        readSortValue: (row) => row.createdAt,
      },
    );

    expect(page1.meta.nextCursor).toBeTruthy();

    const page2SameVehicle = await fetchKeysetListPage(
      {
        endpoint: WORKSHOP_ORDER_CURSOR_ENDPOINT,
        tenantId: TENANT_ID,
        siteId: SITE_ID,
        scopeContextDigest: 'digest-1',
        filterHashInput: workshopOrderListFilterContext({
          vehicleId: VEHICLE_A_ID,
        }),
        sortField: sort.field,
        sortDirection: sort.direction,
        sortConfig: sort.config,
        cursor: page1.meta.nextCursor ?? undefined,
        limit: 1,
        baseWhere: { tenant_id: TENANT_ID, site_id: SITE_ID },
      },
      {
        findMany: async () => [makeRows()[1]],
        mapRow: (row) => row,
        readSortValue: (row) => row.createdAt,
      },
    );
    expect(page2SameVehicle.data).toHaveLength(1);

    await expect(
      fetchKeysetListPage(
        {
          endpoint: WORKSHOP_ORDER_CURSOR_ENDPOINT,
          tenantId: TENANT_ID,
          siteId: SITE_ID,
          scopeContextDigest: 'digest-1',
          filterHashInput: workshopOrderListFilterContext({
            vehicleId: VEHICLE_B_ID,
          }),
          sortField: sort.field,
          sortDirection: sort.direction,
          sortConfig: sort.config,
          cursor: page1.meta.nextCursor ?? undefined,
          limit: 1,
          baseWhere: { tenant_id: TENANT_ID, site_id: SITE_ID },
        },
        {
          findMany: async () => makeRows(),
          mapRow: (row) => row,
          readSortValue: (row) => row.createdAt,
        },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
