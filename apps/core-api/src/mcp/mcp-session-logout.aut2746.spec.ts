import { describe, expect, it, jest } from '@jest/globals';
import { McpSessionService } from './mcp-session.service.js';
import { McpSessionServiceWave2 } from './mcp-session.service.wave2.js';
import { SESSION_ENDED_EVENT } from '../auth/scope-context/session-ended.event.js';

type Closable = { close: jest.Mock<() => Promise<void>> };

function seed(service: unknown, owners: Array<[string, string, string]>) {
  const sessions = (service as { sessions: Map<string, unknown> }).sessions;
  const transports = new Map<string, Closable>();
  for (const [id, userId, tenantId] of owners) {
    const transport: Closable = {
      close: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    transports.set(id, transport);
    sessions.set(id, {
      transport,
      context: {},
      ownerUserId: userId,
      ownerTenantId: tenantId,
      lastActiveMs: Date.now(),
    });
  }
  return { sessions, transports };
}

describe.each([
  ['McpSessionService', McpSessionService],
  ['McpSessionServiceWave2', McpSessionServiceWave2],
])('%s closes sessions on logout (AUT-2746)', (_name, ServiceClass) => {
  it('closes only the sessions of the logged-out user in the ended tenants', () => {
    const service = new ServiceClass({} as never, {} as never, {} as never);
    const { sessions, transports } = seed(service, [
      ['own-a', 'u1', 'tenant-a'],
      ['own-b', 'u1', 'tenant-b'],
      ['other-user', 'u2', 'tenant-a'],
    ]);

    service.closeSessionsOfEndedUser({ userId: 'u1', tenantIds: ['tenant-a'] });

    expect([...sessions.keys()].sort()).toEqual(['other-user', 'own-b']);
    expect(transports.get('own-a')?.close).toHaveBeenCalledTimes(1);
    expect(transports.get('own-b')?.close).not.toHaveBeenCalled();
    expect(transports.get('other-user')?.close).not.toHaveBeenCalled();
  });

  it('listens to the session-ended event', () => {
    expect(SESSION_ENDED_EVENT).toBe('auth.session-ended');
    expect(
      Reflect.getMetadataKeys(ServiceClass.prototype.closeSessionsOfEndedUser),
    ).not.toHaveLength(0);
  });
});
