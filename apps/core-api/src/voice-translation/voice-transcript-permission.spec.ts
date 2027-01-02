import { describe, expect, it } from 'vitest';
import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { VoiceTranslationController } from './voice-translation.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

function authorizeTest(user: unknown, role?: TenantMemberRole) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: async () => (role ? memberRow(role) : null),
    },
  } as never);
  const context = {
    getClass: () => VoiceTranslationController,
    getHandler: () => VoiceTranslationController.prototype.testConnection,
    switchToHttp: () => ({
      getRequest: () => ({
        user,
        method: 'POST',
        path: '/api/voice-translation/settings/test-connection',
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

function authorizeUpload(user: unknown, role?: TenantMemberRole) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: async () => (role ? memberRow(role) : null),
    },
  } as never);
  const context = {
    getClass: () => VoiceTranslationController,
    getHandler: () => VoiceTranslationController.prototype.transcribe,
    switchToHttp: () => ({
      getRequest: () => ({
        user,
        method: 'POST',
        path: '/api/voice-translation/transcribe',
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

const member = { userId: 'u1', email: 'user@example.com', tenantId: 't1' };

describe('Voice transcript permissions', () => {
  it.each(['OWNER', 'ADMIN', 'SALES'] as const)(
    'allows %s before processing the upload stream',
    async (role) => {
      await expect(authorizeUpload({ ...member, role }, role)).resolves.toBe(
        true,
      );
    },
  );

  it.each(['TECH', 'DEMO', 'ACCOUNTING'] as const)(
    'forbids %s before accepting the audio upload',
    async (role) => {
      await expect(authorizeUpload({ ...member, role }, role)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['MECHANIC', 'SERVICE_ADVISOR'])(
    'forbids the unrecognized %s role',
    async (role) => {
      await expect(authorizeUpload({ ...member, role })).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('forbids API key principals before accepting the audio upload', async () => {
    await expect(
      authorizeUpload({ ...member, role: 'API_KEY', apiKeyId: 'key-1' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('forbids requests without an authenticated user', async () => {
    await expect(authorizeUpload(undefined)).rejects.toThrow(
      ForbiddenException,
    );
  });

  describe('settings test-connection', () => {
    it.each(['OWNER', 'ADMIN'] as const)('allows %s', async (role) => {
      await expect(authorizeTest({ ...member, role }, role)).resolves.toBe(
        true,
      );
    });

    it.each(['SALES', 'TECH', 'ACCOUNTING', 'DEMO'] as const)(
      'forbids %s from probing the tenant Google credential',
      async (role) => {
        await expect(authorizeTest({ ...member, role }, role)).rejects.toThrow(
          ForbiddenException,
        );
      },
    );
  });
});
