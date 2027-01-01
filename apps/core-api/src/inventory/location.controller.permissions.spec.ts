import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { LocationController } from './location.controller.js';

type Handler = (...args: never[]) => unknown;
type Route = { handler: string; method: string; path: string };

const WRITES: Route[] = [
  { handler: 'create', method: 'POST', path: '/api/inventory/locations' },
  { handler: 'update', method: 'PATCH', path: '/api/inventory/locations/l1' },
  { handler: 'remove', method: 'DELETE', path: '/api/inventory/locations/l1' },
];

const READS: Route[] = [
  { handler: 'findAll', method: 'GET', path: '/api/inventory/locations' },
  { handler: 'getTree', method: 'GET', path: '/api/inventory/locations/tree' },
  { handler: 'getBins', method: 'GET', path: '/api/inventory/locations/bins' },
  {
    handler: 'getChildren',
    method: 'GET',
    path: '/api/inventory/locations/l1/children',
  },
];

function canActivate(role: string, route: Route): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => LocationController,
    getHandler: () =>
      (LocationController.prototype as unknown as Record<string, Handler>)[
        route.handler
      ],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: route.method,
        path: route.path,
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('LocationController permissions (AUT-2141)', () => {
  it('classifies every controller handler in the operation table', () => {
    const handlers = Object.getOwnPropertyNames(
      LocationController.prototype,
    ).filter((name) => name !== 'constructor');
    const classified = handlers.filter(
      (name) => `LocationController.${name}` in OPERATION_TABLE,
    );
    expect(classified.sort()).toEqual(handlers.sort());
    const routed = [...WRITES, ...READS].map((r) => r.handler);
    expect([...routed].sort()).toEqual([...handlers].sort());
  });

  it.each(['ACCOUNTING', 'TECH'])('denies %s on all writes', async (role) => {
    for (const route of WRITES) {
      await expect(canActivate(role, route)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['ACCOUNTING', 'TECH'])('denies %s on all reads', async (role) => {
    for (const route of READS) {
      await expect(canActivate(role, route)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every write and read route',
    async (role) => {
      for (const route of [...WRITES, ...READS]) {
        await expect(canActivate(role, route)).resolves.toBe(true);
      }
    },
  );
});
