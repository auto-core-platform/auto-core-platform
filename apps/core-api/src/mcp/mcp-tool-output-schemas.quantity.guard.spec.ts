import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mcpToolOutputSchemasWithWave2 } from './mcp-tool-output-schemas.merged.wave2.js';

const QUANTITY_KEY = /quantity|qty|stock|available/i;
// Deliberate exemptions (not an allowlist of tool fields): counts of records
// (e.g. unvalued_stock_item_count) and day spans (days_in_stock) are integers
// by nature, not quantities.
const COUNT_KEY = /(_count|Count)$|^days_/;

function containsInteger(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) {
    return false;
  }
  const { type, anyOf, oneOf } = schema as {
    type?: unknown;
    anyOf?: unknown[];
    oneOf?: unknown[];
  };
  if (type === 'integer') {
    return true;
  }
  if (Array.isArray(type) && type.includes('integer')) {
    return true;
  }
  return [...(anyOf ?? []), ...(oneOf ?? [])].some(containsInteger);
}

function findIntegerQuantityPaths(node: unknown, path: string): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((item, i) =>
      findIntegerQuantityPaths(item, `${path}[${i}]`),
    );
  }
  if (node === null || typeof node !== 'object') {
    return [];
  }
  const hits: string[] = [];
  for (const [key, value] of Object.entries(node)) {
    const child = `${path}.${key}`;
    const isIntegerSchema = containsInteger(value);
    if (QUANTITY_KEY.test(key) && !COUNT_KEY.test(key) && isIntegerSchema) {
      hits.push(child);
    }
    hits.push(...findIntegerQuantityPaths(value, child));
  }
  return hits;
}

describe('MCP output schemas: quantity fields are never integer (AUT-2552)', () => {
  it('has no integer quantity/qty/stock/available field in any tool output schema', () => {
    const offenders = Object.entries(mcpToolOutputSchemasWithWave2).flatMap(
      ([tool, schema]) =>
        findIntegerQuantityPaths(
          z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }),
          tool,
        ),
    );
    expect(offenders).toEqual([]);
  });

  it('detects an integer quantity field (negative control)', () => {
    const schema = z.toJSONSchema(
      z.object({ items: z.array(z.object({ qty_free: z.number().int() })) }),
    );
    expect(findIntegerQuantityPaths(schema, 'x')).toHaveLength(1);
  });

  it('detects a nullable integer quantity field', () => {
    const schema = z.toJSONSchema(
      z.object({ quantity: z.number().int().nullable() }),
    );
    expect(findIntegerQuantityPaths(schema, 'x')).toHaveLength(1);
  });

  it('search_parts accepts mixed pcs and l rows with fractional stock', () => {
    const row = {
      id: '00000000-0000-4000-8000-000000000001',
      catalog_item_id: '00000000-0000-4000-8000-000000000001',
      sku: 'QA24-R8-013',
      name: 'Oil',
      brand: 'X',
      brand_id: null,
      price: 1,
      status: 'IN_STOCK',
      quantity_available: 2.5,
      unit: 'l',
      warehouse_location: null,
      bin_id: null,
      bin_label: null,
    };
    const parsed = mcpToolOutputSchemasWithWave2.search_parts.safeParse({
      data: [
        row,
        { ...row, unit: 'pcs', quantity_available: 3 },
        { ...row, unit: 'pcs', quantity_available: 2.5 },
      ],
      meta: { total: 3, page: 1, pageSize: 20, pageCount: 1 },
    });
    expect(parsed.error?.issues).toBeUndefined();
    expect(parsed.success).toBe(true);
  });
});
