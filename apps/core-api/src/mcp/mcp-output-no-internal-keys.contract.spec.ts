import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LocationType } from '@prisma/client';
import { mcpToolOutputSchemasWithWave2 } from './mcp-tool-output-schemas.merged.wave2.js';
import { toMcpJsonObject } from './mcp-output.util.js';
import { McpRecordReadService } from './mcp-record-read.service.js';
import { McpReadToolService } from './mcp-read-tool.service.js';
import { McpToolHandlerService } from './mcp-tool-handler.service.js';
import {
  HANDLER_SPEC_CONTEXT,
  handlerSpecActionLog,
} from './mcp-tool-handler.spec.support.js';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import type { McpWorkshopOrderDetailReadService } from './mcp-workshop-order-detail.read.service.js';
import type { McpWritePipelineService } from './mcp-write-pipeline.service.js';
import { passThroughCostVisibility } from './mcp-cost-visibility.spec.support.js';

/** Keys that never appear in an MCP output schema or answer without an explicit allowlist entry. */
const FORBIDDEN_KEYS = ['tenant_id', 'tenantId', 'deletedAt'];

const CREATED = new Date('2026-12-10T08:00:00.000Z');

/** Allowlist of `<tool>:<key>` pairs; it may only shrink. */
const ALLOWED: ReadonlySet<string> = new Set<string>([]);

function collectKeys(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((child) => collectKeys(child, found));
    return;
  }
  if (node === null || typeof node !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    found.add(key);
    collectKeys(child, found);
  }
}

function forbiddenSchemaKeys(schemas: Record<string, z.ZodType>): string[] {
  const offenders: string[] = [];
  for (const [tool, schema] of Object.entries(schemas)) {
    const json = z.toJSONSchema(schema, {
      io: 'output',
      unrepresentable: 'any',
    }) as { properties?: unknown };
    const propertyNames = new Set<string>();
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (node === null || typeof node !== 'object') {
        return;
      }
      const record = node as Record<string, unknown>;
      if (record.properties && typeof record.properties === 'object') {
        Object.keys(record.properties).forEach((key) => propertyNames.add(key));
      }
      Object.values(record).forEach(walk);
    };
    walk(json);
    for (const key of FORBIDDEN_KEYS) {
      if (propertyNames.has(key) && !ALLOWED.has(`${tool}:${key}`)) {
        offenders.push(`${tool}:${key}`);
      }
    }
  }
  return offenders;
}

describe('MCP outputs carry no internal keys (AUT-2568)', () => {
  it('no output schema of the registry declares tenant_id, tenantId or deletedAt', () => {
    expect(forbiddenSchemaKeys(mcpToolOutputSchemasWithWave2)).toEqual([]);
  });

  it('fails for a new tool whose schema declares tenant_id', () => {
    const offenders = forbiddenSchemaKeys({
      new_tool: z.object({
        data: z.array(z.object({ id: z.string(), tenant_id: z.string() })),
      }),
    });
    expect(offenders).toEqual(['new_tool:tenant_id']);
  });

  describe('real tool answers through the handler', () => {
    const rawLocation = {
      id: 'loc-1',
      tenant_id: 't1',
      site_id: 's1',
      code: 'WH1',
      name: 'Hauptlager',
      type: LocationType.warehouse,
      is_system: false,
      parent_id: null,
      createdAt: CREATED,
      updatedAt: CREATED,
      deletedAt: null,
    };
    const locationLink = {
      id: 'loc-1',
      code: 'WH1',
      name: 'Hauptlager',
      type: LocationType.warehouse,
    };

    function buildHandler() {
      const services = {
        customerService: {
          findAll: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'c1',
                tenant_id: 't1',
                first_name: 'Max',
                last_name: 'Muster',
                deletedAt: null,
                password_hash: 'internal',
                createdAt: CREATED,
              },
            ],
            total: 1,
          }),
        },
        vehicleService: {
          findAll: vi.fn().mockResolvedValue({
            data: [
              {
                id: 'v1',
                tenant_id: 't1',
                make: 'VW',
                site_id: 's1',
                location: rawLocation,
              },
            ],
            meta: { total: 1 },
          }),
          findOne: vi.fn().mockResolvedValue({
            id: 'v1',
            tenant_id: 't1',
            make: 'VW',
            location: rawLocation,
            customer: { id: 'c1', tenant_id: 't1', deletedAt: null },
          }),
        },
        locationService: {
          getBins: vi.fn().mockResolvedValue([
            {
              id: 'bin-1',
              name: 'Regal A',
              code: 'A1',
              type: LocationType.bin,
              parent: rawLocation,
            },
          ]),
        },
        workshopBoardService: {
          getBoardResources: vi.fn().mockResolvedValue({
            bays: [
              { id: 'bay-1', name: 'Bay 1', isActive: true, sortOrder: 1 },
            ],
          }),
        },
      };
      const noop = {} as never;
      const recordReads = new McpRecordReadService(
        services.customerService as never,
        services.vehicleService as never,
        noop,
        services.locationService as never,
        services.workshopBoardService as never,
        noop,
        noop,
        noop,
      );
      const workshopOrderDetail = {
        getWorkshopOrder: vi.fn().mockResolvedValue({
          id: 'wo-1',
          tenant_id: 't1',
          deletedAt: null,
          tasks: [{ id: 'task-1', tenant_id: 't1', deletedAt: null }],
        }),
      };
      const readTools = new McpReadToolService(
        noop,
        noop,
        noop,
        recordReads,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        noop,
        workshopOrderDetail as unknown as McpWorkshopOrderDetailReadService,
      );
      return new McpToolHandlerService(
        handlerSpecActionLog() as unknown as AgentActionLogService,
        {} as unknown as McpWritePipelineService,
        noop,
        readTools,
        passThroughCostVisibility,
      );
    }

    it.each([
      ['list_bins', {}],
      ['search_vehicles', {}],
      ['get_vehicle', { vehicle_id: '00000000-0000-4000-8000-000000000001' }],
      ['search_customers', {}],
      [
        'get_workshop_order',
        { workshop_order_id: '00000000-0000-4000-8000-000000000002' },
      ],
      ['list_bays', {}],
    ] as const)(
      '%s answers without tenant_id, tenantId or deletedAt',
      async (tool, args) => {
        const answer = await buildHandler().executeTool(
          tool,
          args,
          HANDLER_SPEC_CONTEXT,
        );
        const keys = new Set<string>();
        collectKeys(toMcpJsonObject(answer), keys);
        const leaked = FORBIDDEN_KEYS.filter(
          (key) => keys.has(key) && !ALLOWED.has(`${tool}:${key}`),
        );
        expect(leaked).toEqual([]);
      },
    );

    it('list_bins projects parent to id, code, name and type', async () => {
      const answer = (await buildHandler().executeTool(
        'list_bins',
        {},
        HANDLER_SPEC_CONTEXT,
      )) as { data: Array<{ parent: unknown }> };
      expect(answer.data[0].parent).toEqual(locationLink);
    });

    it('get_vehicle location is a link without site_id or timestamps', async () => {
      const answer = (await buildHandler().executeTool(
        'get_vehicle',
        { vehicle_id: '00000000-0000-4000-8000-000000000001' },
        HANDLER_SPEC_CONTEXT,
      )) as { location: unknown };
      expect(answer.location).toEqual(locationLink);
      expect(Object.keys(answer.location as object).sort()).toEqual([
        'code',
        'id',
        'name',
        'type',
      ]);
    });

    it('search_vehicles location is a link without site_id or timestamps', async () => {
      const answer = (await buildHandler().executeTool(
        'search_vehicles',
        {},
        HANDLER_SPEC_CONTEXT,
      )) as { data: Array<{ location: unknown }> };
      expect(answer.data[0].location).toEqual(locationLink);
    });

    it('search_customers returns only the fields of the published customer schema', async () => {
      const answer = (await buildHandler().executeTool(
        'search_customers',
        {},
        HANDLER_SPEC_CONTEXT,
      )) as { data: Array<Record<string, unknown>> };
      expect(answer.data[0]).not.toHaveProperty('password_hash');
      expect(answer.data[0]).toMatchObject({ id: 'c1', last_name: 'Muster' });
    });
  });
});
