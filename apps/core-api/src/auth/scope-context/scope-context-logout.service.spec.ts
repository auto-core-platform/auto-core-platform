import { describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { ScopeContextLogoutService } from './scope-context-logout.service.js';
import { SessionLineageGate } from './session-lineage-gate.service.js';
import { EndedSessionLineageService } from './ended-session-lineage.service.js';
import { SystemPrismaService } from '../../prisma/system-prisma.service.js';
import { SESSION_ENDED_EVENT } from './session-ended.event.js';
import { SCOPE_CONTEXT_IDP_PORT } from './scope-context-idp.port.js';

describe('ScopeContextLogoutService (AUT-937)', () => {
  const markEnded = jest.fn((..._args: unknown[]) => undefined);
  const emitAsync = jest.fn(async (..._args: unknown[]) => []);

  it('returns 503 when scope context HMAC is not configured', async () => {
    const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET;
    delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
    try {
      const moduleRef = await Test.createTestingModule({
        providers: [
          ScopeContextLogoutService,
          {
            provide: EndedSessionLineageService,
            useValue: { recordEndedLineageForMemberships: jest.fn() },
          },
          {
            provide: SystemPrismaService,
            useValue: { tenantMember: { findMany: jest.fn() } },
          },
          { provide: SessionLineageGate, useValue: { markEnded } },
          { provide: EventEmitter2, useValue: { emitAsync } },
          {
            provide: SCOPE_CONTEXT_IDP_PORT,
            useValue: {
              verifyIdTokenWithRevocation: jest.fn(async () => ({
                sub: 'uid',
                authTimeSeconds: 1_700_000_000,
              })),
            },
          },
        ],
      }).compile();

      const service = moduleRef.get(ScopeContextLogoutService);
      await expect(
        service.logout(
          {
            userId: 'uid',
            email: 'u@example.com',
            tenantId: 'tenant-a',
            role: 'ADMIN',
          },
          'token',
        ),
      ).rejects.toThrow(
        new ServiceUnavailableException(
          'Scope context is not configured: SCOPE_CONTEXT_HMAC_SECRET is not set.',
        ),
      );
    } finally {
      if (previous !== undefined) {
        process.env.SCOPE_CONTEXT_HMAC_SECRET = previous;
      }
    }
  });

  it('revokes via the IdP port and records lineage (AUT-1269)', async () => {
    const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET;
    process.env.SCOPE_CONTEXT_HMAC_SECRET =
      'aut-1269-test-hmac-secret-0123456789';
    try {
      const revokeRefreshTokens = jest.fn(async (_sub: string) => undefined);
      const recordEndedLineageForMemberships = jest.fn(async () => undefined);
      const moduleRef = await Test.createTestingModule({
        providers: [
          ScopeContextLogoutService,
          {
            provide: EndedSessionLineageService,
            useValue: { recordEndedLineageForMemberships },
          },
          {
            provide: SystemPrismaService,
            useValue: {
              tenantMember: {
                findMany: jest.fn(async () => [{ tenant_id: 'tenant-a' }]),
              },
              user: { findFirst: jest.fn(async () => null) },
            },
          },
          { provide: SessionLineageGate, useValue: { markEnded } },
          { provide: EventEmitter2, useValue: { emitAsync } },
          {
            provide: SCOPE_CONTEXT_IDP_PORT,
            useValue: {
              verifyIdTokenWithRevocation: jest.fn(async () => ({
                sub: 'uid',
                authTimeSeconds: 1_700_000_000,
              })),
              revokeRefreshTokens,
            },
          },
        ],
      }).compile();

      await moduleRef.get(ScopeContextLogoutService).logout(
        {
          userId: 'uid',
          email: 'u@example.com',
          tenantId: 'tenant-a',
          role: 'ADMIN',
        },
        'token',
      );

      expect(revokeRefreshTokens).toHaveBeenCalledWith('uid');
      expect(recordEndedLineageForMemberships).toHaveBeenCalledTimes(1);
      expect(markEnded).toHaveBeenCalledWith(
        [expect.objectContaining({ tenantId: 'tenant-a' })],
        'uid',
        1_700_000_000,
      );
      expect(emitAsync).toHaveBeenCalledWith(SESSION_ENDED_EVENT, {
        userId: 'uid',
        tenantIds: ['tenant-a'],
      });
    } finally {
      if (previous === undefined) delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
      else process.env.SCOPE_CONTEXT_HMAC_SECRET = previous;
    }
  });

  it('still marks the lineage ended and emits SESSION_ENDED_EVENT with allTenants when 0 memberships are active (S28)', async () => {
    const previous = process.env.SCOPE_CONTEXT_HMAC_SECRET;
    process.env.SCOPE_CONTEXT_HMAC_SECRET =
      'test-secret-value-at-least-32-chars';
    const recordEndedLineageForMemberships = jest.fn(async () => undefined);
    const markEnded = jest.fn();
    const emitAsync = jest.fn<(...args: unknown[]) => Promise<unknown[]>>(
      async () => [],
    );
    const revokeRefreshTokens = jest.fn(async () => undefined);
    try {
      const moduleRef = await Test.createTestingModule({
        providers: [
          ScopeContextLogoutService,
          {
            provide: EndedSessionLineageService,
            useValue: { recordEndedLineageForMemberships },
          },
          {
            provide: SystemPrismaService,
            useValue: {
              tenantMember: {
                findMany: jest.fn(async () => []),
              },
              user: { findFirst: jest.fn(async () => null) },
            },
          },
          { provide: SessionLineageGate, useValue: { markEnded } },
          { provide: EventEmitter2, useValue: { emitAsync } },
          {
            provide: SCOPE_CONTEXT_IDP_PORT,
            useValue: {
              verifyIdTokenWithRevocation: jest.fn(async () => ({
                sub: 'uid',
                authTimeSeconds: 1_700_000_000,
              })),
              revokeRefreshTokens,
            },
          },
        ],
      }).compile();

      await moduleRef.get(ScopeContextLogoutService).logout(
        {
          userId: 'uid',
          email: 'u@example.com',
          tenantId: 'tenant-a',
          role: 'ADMIN',
        },
        'token',
      );

      expect(markEnded).toHaveBeenCalledWith(
        [{ tenantId: 'tenant-a' }],
        'uid',
        1_700_000_000,
      );
      expect(emitAsync).toHaveBeenCalledWith(SESSION_ENDED_EVENT, {
        userId: 'uid',
        tenantIds: ['tenant-a'],
        allTenants: true,
      });
    } finally {
      if (previous === undefined) delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
      else process.env.SCOPE_CONTEXT_HMAC_SECRET = previous;
    }
  });
});
