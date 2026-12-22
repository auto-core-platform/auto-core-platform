import { describe, expect, it, jest } from '@jest/globals';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { VehicleCostVisibility } from '../vehicle-stock/vehicle-cost-visibility.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import type { McpReadToolService } from './mcp-read-tool.service.js';

const VEHICLE_ID = '00000000-0000-4000-8000-000000000001';
const vehicle = {
  id: VEHICLE_ID,
  make: 'Volvo',
  stock_cost_basis: '23500.00',
  purchases: [{ status: 'RECEIVED', purchase_price: '23500.00' }],
  sales: [{ cost_basis_snapshot: '23500.00' }],
  invoices: [{ snapshot: { margin: { cost_basis: '23500.00' } } }],
};

function handler(permissions: string[], result: unknown) {
  const visibility = new VehicleCostVisibility(
    {
      getAuthenticatedUser: () => ({ userId: 'u1', role: 'SALES' }),
      getTenantId: () => Promise.resolve('t1'),
    } as unknown as TenantContextService,
    {
      resolve: jest.fn<() => Promise<unknown>>().mockResolvedValue({
        permissions: new Set(permissions),
      }),
    } as unknown as PermissionResolver,
  );
  const log = {
    record: async (_row: unknown, work: () => Promise<unknown>) => ({
      workResult: await work(),
    }),
  } as unknown as AgentActionLogService;
  const reads = {
    run: () => Promise.resolve(result),
  } as unknown as McpReadToolService;
  return new McpToolHandlerService(
    log,
    {} as never,
    {} as never,
    reads,
    visibility,
  );
}

const context = { agentId: 'mcp:test', onBehalfOfUserId: 'u1' };

describe('MCP vehicle tools and vehicle_stock.cost.read (AUT-3578)', () => {
  it.each([
    ['search_vehicles', {}, { data: [vehicle] }],
    ['get_vehicle', { vehicle_id: VEHICLE_ID }, vehicle],
  ] as const)(
    '%s returns no Einstand without the permission and keeps it with it',
    async (tool, args, result) => {
      const hidden = await handler(['vehicle.read'], result).executeTool(
        tool,
        args,
        context,
      );
      expect(JSON.stringify(hidden)).toContain('Volvo');
      expect(JSON.stringify(hidden)).not.toContain('23500');

      const shown = await handler(
        ['vehicle_stock.cost.read'],
        result,
      ).executeTool(tool, args, context);
      expect(shown).toEqual(result);
    },
  );

  it('redacts before the size cap, so a truncated preview holds no Einstand', async () => {
    const big = { ...vehicle, note: 'x'.repeat(200_000) };
    const hidden = await handler([], big).executeTool(
      'get_vehicle',
      { vehicle_id: VEHICLE_ID },
      context,
    );
    expect(hidden).toHaveProperty('__truncated__', true);
    expect(JSON.stringify(hidden)).not.toContain('23500');
  });
});
