import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Provider } from '@nestjs/common';
import { McpAuthorization } from './mcp.authorization.js';
import { McpCapabilityGateService } from './mcp-capability-gate.service.js';
import type { McpSessionService } from './mcp-session.service.js';

/** Lets every caller see and call every tool. */
export const OPEN_MCP_ACCESS_PROVIDERS: Provider[] = [
  {
    provide: McpCapabilityGateService,
    useValue: { hiddenToolNames: async () => new Set<string>() },
  },
  {
    provide: McpAuthorization,
    useValue: {
      forSession: () => async () => undefined,
      hiddenToolNames: async () => new Set<string>(),
    },
  },
];

/** Real session service behind a plain HTTP server; the x-test-user header names the caller as `user|tenant`. */
export async function serveMcpSessions(
  service: Pick<McpSessionService, 'handleHttpRequest'>,
): Promise<{ url: string; close: () => Promise<void> }> {
  const http = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const [userId, tenantId] = String(req.headers['x-test-user']).split('|');
      const raw = Buffer.concat(chunks).toString();
      const body: unknown = raw ? JSON.parse(raw) : undefined;
      service
        .handleHttpRequest(req, res, body, {
          userId,
          email: `${userId}@example.com`,
          tenantId,
          role: 'ADMIN',
        })
        .catch(() => res.end());
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}
