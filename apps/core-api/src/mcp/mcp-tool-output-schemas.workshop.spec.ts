import { describe, expect, it } from 'vitest';
import { mcpWorkshopOutputSchemas } from './mcp-tool-output-schemas.workshop.js';

const order = (odometer: number | null, fuel_level: number | null) => ({
  id: 'order-1',
  site_id: 'site-1',
  order_number: 'WO-2026-0001',
  status: 'SCHEDULED',
  purpose: 'CUSTOMER_REPAIR',
  customer_id: 'customer-1',
  vehicle_id: 'vehicle-1',
  staging_location_id: null,
  mechanic_id: null,
  bay_id: null,
  odometer,
  fuel_level,
  reported_issue: null,
  notes: null,
  scheduled_start_at: null,
  scheduled_end_at: null,
  createdAt: '2026-12-10T08:00:00.000Z',
  updatedAt: '2026-12-10T08:00:00.000Z',
  vehicle: { id: 'vehicle-1', make: 'VW', model: 'Golf', plate: 'W-1' },
  tasks: [],
});

describe('workshop order MCP output schemas (AUT-1815)', () => {
  it.each([
    ['not captured', null, null],
    ['captured', 87000, 25],
    ['a real zero', 0, 0],
  ])('list_workshop_orders accepts an order with km/fuel %s', (_, km, fuel) => {
    const result = mcpWorkshopOutputSchemas.list_workshop_orders.safeParse({
      data: [order(km, fuel)],
      meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
    });
    expect(result.success).toBe(true);
  });

  it('get_workshop_order accepts an order without km/fuel', () => {
    const result = mcpWorkshopOutputSchemas.get_workshop_order.safeParse({
      ...order(null, null),
      labor_summary: {
        line_items: [],
        totals: {
          revenue: '0.00',
          cost: null,
          margin: null,
          margin_percent: null,
          standard_hours: '0.00',
          actual_hours: '0.00',
          efficiency: null,
        },
        has_cost_data: false,
      },
    });
    expect(result.success).toBe(true);
  });

  it('still rejects a negative odometer', () => {
    const result = mcpWorkshopOutputSchemas.list_workshop_orders.safeParse({
      data: [order(-1, 10)],
      meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
    });
    expect(result.success).toBe(false);
  });
});
