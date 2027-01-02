import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { MCP_THROTTLER_OPTIONS, isMcpRequest } from './mcp-throttling.js';

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  },
};

const contextFor = (url: string, body: unknown = INITIALIZE) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({ originalUrl: url, body }),
    }),
  }) as unknown as ExecutionContext;

describe('MCP throttler', () => {
  it('counts session openings on /api/mcp, not tool calls or other routes', () => {
    const skipIf = MCP_THROTTLER_OPTIONS.skipIf!;
    expect(skipIf(contextFor('/api/mcp'))).toBe(false);
    expect(skipIf(contextFor('/api/mcp?x=1'))).toBe(false);
    expect(skipIf(contextFor('/api/customers'))).toBe(true);
    expect(
      skipIf(
        contextFor('/api/mcp', { jsonrpc: '2.0', method: 'tools/call', id: 2 }),
      ),
    ).toBe(true);
    expect(isMcpRequest({ originalUrl: '/api/mcp/', url: '/' })).toBe(true);
  });
});
