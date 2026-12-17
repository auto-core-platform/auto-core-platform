import { z } from 'zod';
import { LocationType } from '@prisma/client';
import { mcpToolOutputSchemasWithWave2 } from './mcp-tool-output-schemas.merged.wave2.js';
import { capMcpToolPayload } from './mcp-output.util.js';
import { McpRecordReadService } from './mcp-record-read.service.js';

/** Keys that never appear in an MCP output schema or answer without an explicit allowlist entry. */
const FORBIDDEN_KEYS = ['tenant_id', 'tenantId', 'deletedAt'];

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

  it('removes tenant keys from raw rows in every answer, nested and in lists', () => {
    const payload = capMcpToolPayload({
      data: [
        {
          id: 'c1',
          tenant_id: 't1',
          vehicle: { id: 'v1', tenantId: 't1', plate: 'W-1' },
        },
      ],
      meta: { total: 1 },
    });
    const keys = new Set<string>();
    collectKeys(payload, keys);
    expect(keys.has('tenant_id')).toBe(false);
    expect(keys.has('tenantId')).toBe(false);
    expect(payload).toEqual({
      data: [{ id: 'c1', vehicle: { id: 'v1', plate: 'W-1' } }],
      meta: { total: 1 },
    });
  });

  it('list_bins projects parent to id, code, name and type', async () => {
    const createdAt = new Date('2026-12-10T08:00:00.000Z');
    const parent = {
      id: 'loc-1',
      tenant_id: 't1',
      site_id: 's1',
      code: 'WH1',
      name: 'Hauptlager',
      type: LocationType.warehouse,
      is_system: false,
      parent_id: null,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
    };
    const locationService = {
      getBins: jest.fn().mockResolvedValue([
        {
          id: 'bin-1',
          name: 'Regal A',
          code: 'A1',
          type: LocationType.bin,
          parent,
        },
        {
          id: 'bin-2',
          name: 'Ohne Eltern',
          code: 'A2',
          type: LocationType.bin,
          parent: null,
        },
      ]),
    };
    const service = new McpRecordReadService(
      ...([
        {},
        {},
        {},
        locationService,
        {},
        {},
        {},
      ] as unknown as ConstructorParameters<typeof McpRecordReadService>),
    );
    const result = await service.listBins({});
    expect(result.data[0].parent).toEqual({
      id: 'loc-1',
      code: 'WH1',
      name: 'Hauptlager',
      type: LocationType.warehouse,
    });
    expect(result.data[1].parent).toBeNull();
  });
});
