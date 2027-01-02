import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mcpToolOutputSchemas as coreSchemas } from './mcp-tool-output-schemas.registry.js';
import { mcpToolOutputSchemasWithWave2 } from './mcp-tool-output-schemas.merged.wave2.js';

function serialise(schemas: Record<string, z.ZodTypeAny>): string {
  const entries = Object.keys(schemas)
    .sort()
    .map((name) => [
      name,
      z.toJSONSchema(schemas[name], { io: 'output', unrepresentable: 'any' }),
    ]);
  return JSON.stringify(Object.fromEntries(entries), null, 2);
}

describe('MCP tool output schema registry snapshot (AUT-743)', () => {
  it('pins the core tool names', () => {
    expect(Object.keys(coreSchemas).sort()).toMatchSnapshot();
  });

  it('pins the JSON schema of every core output schema', () => {
    expect(serialise(coreSchemas)).toMatchSnapshot();
  });

  it('pins the tool names and JSON schemas of the full composed registry', () => {
    expect(Object.keys(mcpToolOutputSchemasWithWave2).sort()).toMatchSnapshot();
    expect(serialise(mcpToolOutputSchemasWithWave2)).toMatchSnapshot();
  });
});
