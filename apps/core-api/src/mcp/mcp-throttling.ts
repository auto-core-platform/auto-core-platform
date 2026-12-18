import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Request } from 'express';

export const MCP_IP_THROTTLER = 'mcp-ip';

const MCP_PATH = /^\/(?:api\/)?mcp\/?$/i;

export function isMcpRequest(
  request: Pick<Request, 'originalUrl' | 'url'>,
): boolean {
  const target = request.originalUrl ?? request.url ?? '';
  return MCP_PATH.test(target.split(/[?#]/, 1)[0]);
}

/** AUT-2753: 1200 requests per minute and IP (agents burst; the per-user session caps do the fine-grained limiting); the other named throttlers skip /api/mcp. */
export const MCP_THROTTLER_OPTIONS: ThrottlerOptions = {
  name: MCP_IP_THROTTLER,
  limit: 1200,
  ttl: 60_000,
  skipIf: (context: ExecutionContext): boolean =>
    !isMcpRequest(context.switchToHttp().getRequest<Request>()),
};
