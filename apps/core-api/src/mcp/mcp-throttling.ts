import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { Request } from 'express';

export const MCP_IP_THROTTLER = 'mcp-ip';

const MCP_PATH = /^\/(?:api\/)?mcp\/?$/i;

export function isMcpRequest(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = request.originalUrl ?? request.url ?? '';
  return MCP_PATH.test(target.split(/[?#]/, 1)[0]);
}

/**
 * AUT-2753: 300 session openings (`initialize`) per minute and IP. Tool calls inside an open session are not
 * counted: the per-user and per-tenant session caps bound those, and agents legitimately burst.
 */
export const MCP_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: MCP_IP_THROTTLER,
  limit: 300,
  ttl: 60_000,
  skipIf: (context: ExecutionContext): boolean => {
    const request = context.switchToHttp().getRequest<Request>();
    return !isMcpRequest(request) || !isInitializeRequest(request.body);
  },
};
