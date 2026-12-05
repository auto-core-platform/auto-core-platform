import type { INestApplicationContext, Type } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import { runWithExplicitSite } from '../../common/services/explicit-site.storage.js';
import { PrismaService } from '../prisma.service.js';
import { SystemPrismaService } from '../system-prisma.service.js';

export const UI_AUDIT_TENANT_SLUG = 'default-workshop';
export const UI_AUDIT_ADMIN_EMAIL = 'testauto@auto.core.at';
export const UI_AUDIT_MECHANIC_EMAIL = 'tablet-mechanic@auto.core.at';

export type UiAuditActor = { firebaseUid: string; email: string; role: string };

/** Everything a module of the UI audit seed needs: the Nest services, the tenant and its sites. */
export type UiAuditSeedContext = {
  app: INestApplicationContext;
  prisma: PrismaService;
  tenantId: string;
  sites: { main: string; graz: string };
  admin: UiAuditActor;
  log: (line: string) => void;
};

export function service<T>(ctx: UiAuditSeedContext, token: Type<T>): T {
  return ctx.app.get(token, { strict: false });
}

/**
 * Runs `fn` the way an authenticated request would run it: the actor is the tenant user,
 * the active site is `siteId`, and audit rows are marked as `SCRIPT`.
 */
export function runAs<T>(
  ctx: UiAuditSeedContext,
  siteId: string,
  fn: () => Promise<T>,
  actor: UiAuditActor = ctx.admin,
): Promise<T> {
  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: actor.firebaseUid,
      email: actor.email,
      tenantId: ctx.tenantId,
      role: actor.role,
      activeSiteId: siteId,
    });
    TenantContextStorage.setRequestMeta({
      requestId: randomUUID(),
      traceId: randomUUID(),
      source: 'SCRIPT',
    });
    return runWithExplicitSite(siteId, fn);
  });
}

/** Resolves the tenant, its sites and the admin actor that the standard seed created. */
export async function loadUiAuditSeedContext(
  app: INestApplicationContext,
  log: (line: string) => void,
): Promise<UiAuditSeedContext> {
  const prisma = app.get(PrismaService, { strict: false });
  // Tenant, site and user lookups run before a tenant context exists.
  const system = app.get(SystemPrismaService, { strict: false });
  const tenant = await system.tenant.findUnique({
    where: { slug: UI_AUDIT_TENANT_SLUG },
    select: { id: true },
  });
  if (!tenant) {
    throw new Error(
      `Tenant "${UI_AUDIT_TENANT_SLUG}" not found. Run "prisma db seed" first.`,
    );
  }
  const sites = await system.site.findMany({
    where: { tenant_id: tenant.id, code: { in: ['MAIN', 'GRZ'] } },
    select: { id: true, code: true },
  });
  const main = sites.find((site) => site.code === 'MAIN')?.id;
  const graz = sites.find((site) => site.code === 'GRZ')?.id;
  if (!main || !graz) {
    throw new Error(
      'Sites MAIN and GRZ are required. Run "prisma db seed" first.',
    );
  }
  const admin = await loadActor(system, tenant.id, UI_AUDIT_ADMIN_EMAIL);
  return {
    app,
    prisma,
    tenantId: tenant.id,
    sites: { main, graz },
    admin,
    log,
  };
}

export async function loadActor(
  prisma: Pick<SystemPrismaService, 'user'>,
  tenantId: string,
  email: string,
): Promise<UiAuditActor & { userId: string }> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      firebaseUid: true,
      memberships: {
        where: { tenant_id: tenantId, is_active: true },
        select: { role: true },
      },
    },
  });
  const role = user?.memberships[0]?.role;
  if (!user?.firebaseUid || !role) {
    throw new Error(`Seed user ${email} with a tenant membership is required.`);
  }
  return { userId: user.id, firebaseUid: user.firebaseUid, email, role };
}

/**
 * Retries a service call whose interactive transaction expired (Prisma P2028). On a cold app
 * context the first transactions of a kind can exceed the 5 s default while queries compile.
 * The transaction rolled back, so a retry cannot duplicate data.
 */
export async function retryExpiredTransaction<T>(
  fn: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code !== 'P2028' || attempt >= attempts) throw error;
    }
  }
}
