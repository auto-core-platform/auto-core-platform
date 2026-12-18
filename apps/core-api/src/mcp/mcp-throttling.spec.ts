import type { ExecutionContext } from '@nestjs/common';
import { MCP_THROTTLER_OPTIONS, isMcpRequest } from './mcp-throttling.js';

const contextFor = (url: string) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }),
  }) as unknown as ExecutionContext;

describe('MCP throttler', () => {
  it('counts /api/mcp and skips other routes', () => {
    const skipIf = MCP_THROTTLER_OPTIONS.skipIf!;
    expect(skipIf(contextFor('/api/mcp'))).toBe(false);
    expect(skipIf(contextFor('/api/mcp?x=1'))).toBe(false);
    expect(skipIf(contextFor('/api/customers'))).toBe(true);
    expect(isMcpRequest({ originalUrl: '/api/mcp/', url: '/' })).toBe(true);
  });
});
