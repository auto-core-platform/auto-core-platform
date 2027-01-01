import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ApiRootModule } from '../api-root.module.js';
import { AccountingWriteGuard } from './accounting-write.guard.js';
import { PermissionGuard } from './permission.guard.js';
import { legacyAccess, PermissionResolver } from './permission-resolver.js';
import { listRegisteredRoutes } from './route-inventory.js';
import { memberRow } from './member-row.spec.support.js';
import type { LegacyRole } from './operation-types.js';

/** AUT-3896: accounting reads estimates and can neither change, send nor decide them. */
const READS = [
  'list',
  'listPage',
  'cappedCount',
  'getVersion',
  'followUpHistory',
  'listSignatureRequests',
  'getPdf',
  'getPreview',
].map((handler) => `WorkshopEstimateController.${handler}`);

const WRITES = [
  'createQuote',
  'create',
  'quoteTarget',
  'revise',
  'recordFollowUp',
  'blockCalls',
  'send',
  'createSignatureRequest',
  'recordAdvisorDecision',
  'revokeDecision',
  'discardPreview',
  'discard',
  'copy',
  'recordOverrunNotice',
  'resolveExtraWork',
  'requestPdf',
].map((handler) => `WorkshopEstimateController.${handler}`);

const routes = new Map(
  listRegisteredRoutes(ApiRootModule).map((route) => [route.id, route]),
);

async function decide(role: string, id: string): Promise<boolean> {
  const route = routes.get(id);
  if (!route) throw new Error(`Unknown route ${id}`);
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getType: () => 'http',
    getClass: () => route.controller,
    getHandler: () => route.handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'u-1', tenantId: 't-1', role },
        method: route.method,
        path: route.path.replace(/:\w+/g, 'x'),
      }),
    }),
  } as unknown as ExecutionContext;
  try {
    new AccountingWriteGuard().canActivate(context);
    return await new PermissionGuard(resolver).canActivate(context);
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}

describe('AUT-3896 estimate role matrix for accounting', () => {
  it.each(READS)('ACCOUNTING may read %s', async (id) => {
    await expect(decide('ACCOUNTING', id)).resolves.toBe(true);
  });

  it.each(WRITES)('ACCOUNTING is refused %s', async (id) => {
    await expect(decide('ACCOUNTING', id)).resolves.toBe(false);
    await expect(decide('SALES', id)).resolves.toBe(true);
  });

  // The evidence routes check the subject's permission in the handler: estimate yes, consent no.
  it('reads estimate signature evidence but not the privacy declaration', () => {
    const { permissions } = legacyAccess('ACCOUNTING');
    expect(permissions.has('workshop.estimate.read')).toBe(true);
    expect(permissions.has('customer.consent.read')).toBe(false);
    expect(permissions.has('workshop.estimate.send')).toBe(false);
  });

  it.each(READS)('TECH stays refused %s', async (id) => {
    await expect(decide('TECH', id)).resolves.toBe(false);
  });
});
