import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { createRoleBearer } from './role-session.js';
import type { useVehicleStockSuite } from './vehicle-stock-suite.js';

type Suite = ReturnType<typeof useVehicleStockSuite>;

/** One bearer per role that is not the suite's owner, on the owner's site. */
export async function createSaleRoleBearers(
  suite: Suite,
): Promise<Record<string, string>> {
  const { basePrisma, tenantId } = suite;
  const owner = await basePrisma.user.findFirstOrThrow({
    where: { firebaseUid: `e2e-user-${tenantId}` },
  });
  const bearers: Record<string, string> = {};
  for (const role of ['ACCOUNTING', 'TECH', 'SALES'] as const) {
    bearers[role] = `Bearer ${await createRoleBearer(
      suite.app,
      basePrisma,
      {
        tenantId,
        firebaseUid: owner.firebaseUid ?? '',
        email: owner.email,
        role: TenantMemberRole.OWNER,
      },
      owner.active_site_id as string,
      role,
    )}`;
  }
  return bearers;
}

/** A request on the suite's app, as its owner unless a bearer is given. */
export function saleRequests(suite: Suite) {
  return (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    url: string,
    body?: object,
    bearer = `Bearer ${suite.authToken}`,
  ) => {
    const req = request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', bearer);
    return body ? req.send(body) : req;
  };
}
