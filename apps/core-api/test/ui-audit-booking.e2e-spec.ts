import { INestApplication } from '@nestjs/common';
import { OnlineBookingDecisionService } from '../src/online-booking/online-booking-decision.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  UI_AUDIT_BOOKING_SLUG,
  UI_AUDIT_BOOKING_SPECS,
  seedUiAuditBooking,
} from '../src/prisma/ui-audit-seed/ui-audit-booking.js';
import {
  runAs,
  service,
  type UiAuditSeedContext,
} from '../src/prisma/ui-audit-seed/ui-audit-context.js';
import type { UiAuditMasterData } from '../src/prisma/ui-audit-seed/ui-audit-master-data.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * AUT-1897: the UI audit seed switches online booking on for MAIN and adds booking requests,
 * so /workshop/booking-requests is testable without a delivered OTP code.
 */
describe('UI audit seed booking requests (AUT-1897, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let ctx: UiAuditSeedContext;
  let master: Pick<UiAuditMasterData, 'bays'>;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'aut1897');
    const main = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
      select: { id: true },
    });
    ctx = {
      app,
      prisma,
      tenantId: tenant.tenantId,
      sites: { main: main.id, graz: main.id },
      admin: {
        firebaseUid: tenant.firebaseUid,
        email: tenant.email,
        role: tenant.role,
      },
      log: () => undefined,
    };
    const bayIds: string[] = [];
    for (const name of ['Bühne 1', 'Bühne 2', 'Achsmessstand']) {
      const bay = await createTenantAwarePrisma(
        prisma,
        tenant.tenantId,
      ).bay.create({
        data: { tenant_id: tenant.tenantId, site_id: main.id, name },
        select: { id: true },
      });
      bayIds.push(bay.id);
    }
    master = { bays: { main: bayIds, graz: [] } };
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const heldKeys = UI_AUDIT_BOOKING_SPECS.filter(
    (spec) => spec.status === 'HELD',
  ).map((spec) => spec.key);

  /** The way `runUiAuditSeed` calls the step: as the seed admin at site MAIN. */
  const seed = () =>
    runAs(ctx, ctx.sites.main, () => seedUiAuditBooking(ctx, master));

  const listForStaff = () =>
    runAs(ctx, ctx.sites.main, () =>
      service(ctx, OnlineBookingDecisionService).list(),
    );

  const requestCount = () =>
    runAs(
      ctx,
      ctx.sites.main,
      async () =>
        // `await` inside: a Prisma query only runs when awaited, which must happen in the tenant context.
        await prisma.workshopBookingRequest.count({
          where: { tenant_id: tenant.tenantId },
        }),
    );

  it('turns online booking on with the fixed slug and lists the six held requests', async () => {
    await seed();

    const tenantRow = await prisma.tenant.findFirstOrThrow({
      where: { id: tenant.tenantId },
      select: { online_booking_enabled: true },
    });
    expect(tenantRow.online_booking_enabled).toBe(true);
    const settings = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).workshopOnlineBookingSettings.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, site_id: ctx.sites.main },
      select: { public_slug: true },
    });
    expect(settings.public_slug).toBe(UI_AUDIT_BOOKING_SLUG);

    const { items } = await listForStaff();
    expect(items.map((item) => item.message?.slice(0, 9)).sort()).toEqual(
      heldKeys.map((key) => `UIA-BR-${key}`).sort(),
    );
    expect(items).toHaveLength(6);
    expect(items.every((item) => item.bayName !== null)).toBe(true);

    const expiring = items.find((item) =>
      item.message?.startsWith('UIA-BR-06'),
    );
    const minutesLeft =
      (new Date(expiring!.holdExpiresAt).getTime() - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(50);
    expect(minutesLeft).toBeLessThanOrEqual(60);
  });

  it('keeps the rejected and the expired request out of the list', async () => {
    await seed();
    const closed = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).workshopBookingRequest.findMany({
      where: { tenant_id: tenant.tenantId, status: { not: 'HELD' } },
      select: { status: true, reason: true, bay_id: true },
      orderBy: { status: 'asc' },
    });
    expect(closed).toEqual([
      { status: 'REJECTED', reason: 'NO_CAPACITY', bay_id: null },
      { status: 'EXPIRED', reason: 'EXPIRED', bay_id: null },
    ]);
  });

  it('adds nothing on a second run', async () => {
    await seed();
    const first = await requestCount();
    await seed();

    expect(first).toBe(UI_AUDIT_BOOKING_SPECS.length);
    expect(await requestCount()).toBe(first);
    expect((await listForStaff()).items).toHaveLength(6);
  });
});
