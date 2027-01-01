import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { WorkshopHolidayController } from './workshop-holidays.controller.js';
import { WorkshopSettingsController } from './workshop-settings.controller.js';

type Handler = (...args: never[]) => unknown;
type ControllerClass = { prototype: object; name: string };

interface Case {
  controller: ControllerClass;
  handler: string;
  path: string;
}

const CASES: readonly Case[] = [
  {
    controller: WorkshopSettingsController,
    handler: 'copyFromSite',
    path: '/api/workshop/settings/copy-from-site',
  },
  {
    controller: WorkshopHolidayController,
    handler: 'copyHolidaysFromSite',
    path: '/api/workshop/holidays/copy-from-site',
  },
];

function canActivate(role: string, c: Case): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: 'POST',
    path: c.path,
  };
  const context = {
    getClass: () => c.controller,
    getHandler: () =>
      (c.controller.prototype as Record<string, unknown>)[c.handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('Workshop copy-from-site permissions (AUT-2155)', () => {
  const rows = CASES.flatMap((c) =>
    ['TECH', 'SALES', 'ACCOUNTING', 'DEMO'].map((role) => ({
      handler: c.handler,
      role,
      c,
    })),
  );

  it.each(rows)('denies $role on $handler with 403', async ({ role, c }) => {
    await expect(canActivate(role, c)).rejects.toThrow(ForbiddenException);
  });

  it.each(CASES)('allows OWNER and ADMIN on $handler', async (c) => {
    for (const role of ['OWNER', 'ADMIN']) {
      await expect(canActivate(role, c)).resolves.toBe(true);
    }
  });
});
