import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MECHANICS_PATH = '/api/reports/workshop-kpis/mechanics';

type KpiFigures = { labor_net_revenue: string; sold_hours: string };

describe('Workshop KPI reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let tenantSiteId: string;
  let unassignedSiteId: string;
  let foreignSiteId: string;
  let adminToken: string;
  let ownerToken: string;
  let salesToken: string;
  let techToken: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(prisma, 'workshop-kpi');
    tenantId = tenant.tenantId;
    adminToken = createTestAuthToken(auth, tenant);
    // Per-person evaluation turned on (AUT-3975); the switch itself has its own tests below.
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { person_report_enabled_at: new Date() },
    });
    const foreignTenant = await createTestTenant(
      prisma,
      'workshop-kpi-foreign',
    );
    foreignTenantId = foreignTenant.tenantId;

    tenantSiteId = await runWithTenantContext(tenantId, async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const secondSite = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntity.id,
          code: 'SECOND',
          name: 'Second site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      unassignedSiteId = secondSite.id;
      return site.id;
    });
    foreignSiteId = await runWithTenantContext(
      foreignTenant.tenantId,
      async () =>
        (
          await prisma.site.findFirstOrThrow({
            where: { tenant_id: foreignTenant.tenantId },
            select: { id: true },
          })
        ).id,
    );

    await runWithTenantContext(tenantId, async () => {
      const ownerFirebaseUid = `kpi-owner-${tenantId}`;
      const owner = await prisma.user.create({
        data: {
          firebaseUid: ownerFirebaseUid,
          email: `kpi-owner-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: owner.id,
        role: 'OWNER',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: owner.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      ownerToken = auth.createTestToken({
        sub: ownerFirebaseUid,
        email: owner.email,
        tenantId,
        role: 'OWNER',
      });

      const salesFirebaseUid = `kpi-sales-${tenantId}`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `kpi-sales-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: user.id,
        role: 'SALES',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      salesToken = auth.createTestToken({
        sub: salesFirebaseUid,
        email: user.email,
        tenantId,
        role: 'SALES',
      });

      const techFirebaseUid = `kpi-tech-${tenantId}`;
      const tech = await prisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `kpi-tech-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: tech.id,
        role: 'TECH',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: tech.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      techToken = auth.createTestToken({
        sub: techFirebaseUid,
        email: tech.email,
        tenantId,
        role: 'TECH',
      });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (foreignTenantId) await cleanupTestTenantGraph(prisma, foreignTenantId);
    await teardownTestApp(app);
  });

  function report(
    token: string,
    siteId = tenantSiteId,
    path = '/api/reports/workshop-kpis',
  ) {
    return request(app.getHttpServer())
      .get(path)
      .query({
        siteId,
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'mechanic',
      })
      .set('Authorization', `Bearer ${token}`);
  }

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'permits %s to read an authorized site',
    async (role) => {
      const token =
        role === 'OWNER'
          ? ownerToken
          : role === 'SALES'
            ? salesToken
            : adminToken;
      await report(token).expect(200);
    },
  );

  it('returns attendance figures to OWNER and ADMIN (hr.attendance.read) and null to SALES', async () => {
    for (const token of [ownerToken, adminToken]) {
      const { body } = await report(token).expect(200);
      expect(body.totals).toMatchObject({
        attended_hours: '0.00',
        missing_attendance_days: 0,
      });
    }
    const { body } = await report(salesToken).expect(200);
    expect(body.totals).toMatchObject({
      attended_hours: null,
      presence_utilisation_percent: null,
      missing_attendance_days: null,
    });
  });

  it('denies TECH', async () => {
    await report(techToken).expect(403);
    await report(techToken, tenantSiteId, MECHANICS_PATH).expect(403);
  });

  // AUT-1988: per-employee figures need report.workshop_kpi.mechanic.read (OWNER/ADMIN); SALES keeps totals only.
  it.each(['OWNER', 'ADMIN'])(
    'permits %s on the mechanics route',
    async (role) => {
      await report(
        role === 'OWNER' ? ownerToken : adminToken,
        tenantSiteId,
        MECHANICS_PATH,
      ).expect(200);
    },
  );

  it('denies SALES the mechanics route', async () => {
    await report(salesToken, tenantSiteId, MECHANICS_PATH).expect(403);
  });

  it('gives SALES totals without mechanic rows, names or running entries', async () => {
    const { body } = await report(salesToken).expect(200);
    expect(body.data).toEqual([]);
    expect(body.totals).toBeDefined();
    expect(body.meta.unassigned_mechanics).toEqual([]);
    expect(body.open_labor_entries).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('"mechanic_name":"');
  });

  describe('per-person evaluation and 3-person rule (AUT-3975)', () => {
    const SETTING = '/api/reports/workshop-kpi-person-report';
    let mechanicSiteId: string;

    beforeAll(async () => {
      mechanicSiteId = await runWithTenantContext(tenantId, () =>
        seedOneMechanicSite(),
      );
    });

    afterAll(async () => {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { person_report_enabled_at: new Date() },
      });
    });

    async function seedOneMechanicSite() {
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const site = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntity.id,
          code: 'ONE',
          name: 'One mechanic',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
        const member = await prisma.tenantMember.findFirstOrThrow({
          where: { tenant_id: tenantId, role },
          select: { user_id: true },
        });
        await prisma.siteMembership.create({
          data: {
            tenant_id: tenantId,
            user_id: member.user_id,
            site_id: site.id,
            is_active: true,
          },
        });
      }
      const mechanic = await seedTestEmployee(prisma, {
        tenantId,
        name: 'Only Mechanic',
        role: 'MECHANIC',
      });
      await prisma.employeeWorkSchedule.create({
        data: {
          tenant_id: tenantId,
          employee_id: mechanic.id,
          site_id: site.id,
          // Effective before any reported period.
          effective_from: new Date(0),
          days: {
            create: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
              tenant_id: tenantId,
              weekday,
              is_working: weekday <= 5,
              start_time: weekday <= 5 ? '08:00' : null,
              end_time: weekday <= 5 ? '16:00' : null,
              break_minutes: 0,
            })),
          },
        },
      });
      return site.id;
    }

    const put = (token: string, body: object) =>
      request(app.getHttpServer())
        .put(SETTING)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const setting = (token: string) =>
      request(app.getHttpServer())
        .get(SETTING)
        .set('Authorization', `Bearer ${token}`);
    const totalsOf = async (token: string, path?: string) =>
      (await report(token, mechanicSiteId, path).expect(200)).body as {
        data: unknown[];
        totals: Record<string, unknown>;
      };

    it('hides the figures of a one-mechanic site from SALES and keeps revenue and orders', async () => {
      const { totals } = await totalsOf(salesToken);

      expect(totals).toMatchObject({
        figures_hidden: true,
        utilisation_percent: null,
        productivity_percent: null,
        available_hours: null,
        clocked_hours: null,
        sold_hours: null,
        labor_net_revenue: null,
        parts_net_revenue: null,
        fees_net_revenue: null,
        effective_hourly_rate: null,
        net_revenue: '0.00',
        closed_orders: 0,
      });
    });

    it('is off until the owner confirms, then stores who, when and which basis', async () => {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { person_report_enabled_at: null },
      });
      const before = await totalsOf(ownerToken, MECHANICS_PATH);
      expect(before.data).toEqual([]);
      expect(before.totals.figures_hidden).toBe(true);
      expect((await setting(salesToken).expect(200)).body).toMatchObject({
        enabled: false,
        countries: ['AT'],
      });

      await put(ownerToken, { enabled: true }).expect(400);
      const { body } = await put(ownerToken, {
        enabled: true,
        basis: 'WORKS_AGREEMENT',
      }).expect(200);

      expect(body).toMatchObject({
        enabled: true,
        basis: 'WORKS_AGREEMENT',
        enabled_by_name: expect.stringContaining('kpi-owner'),
      });
      expect(Date.parse(body.enabled_at)).not.toBeNaN();
      await expect(
        prisma.tenant.findUniqueOrThrow({ where: { id: foreignTenantId } }),
      ).resolves.toMatchObject({ person_report_enabled_at: null });
      await expect(
        runWithTenantContext(tenantId, () =>
          prisma.auditLog.count({
            where: {
              tenant_id: tenantId,
              source: 'workshop-kpi-person-report',
            },
          }),
        ),
      ).resolves.toBeGreaterThan(0);
      const after = await totalsOf(ownerToken, MECHANICS_PATH);
      expect(after.totals.figures_hidden).toBe(false);
      expect(after.data).toHaveLength(1);
    });

    it('takes effect at once when turned off', async () => {
      await put(ownerToken, { enabled: false }).expect(200);

      const off = await totalsOf(ownerToken, MECHANICS_PATH);

      expect(off.data).toEqual([]);
      expect(off.totals.figures_hidden).toBe(true);
    });

    it('lets only the OWNER change the setting', async () => {
      const body = { enabled: true, basis: 'WORKS_AGREEMENT' };
      await put(adminToken, body).expect(403);
      await put(salesToken, body).expect(403);
      await put(techToken, body).expect(403);
      await setting(techToken).expect(403);
    });
  });

  it('isolates unauthorized sites within and across tenants', async () => {
    await report(adminToken, unassignedSiteId).expect(404);
    await report(adminToken, foreignSiteId).expect(404);
  });

  it('validates the date range and grouping query', async () => {
    await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({ siteId: tenantSiteId, from: '2026-02-01', to: '2026-01-01' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({
        siteId: tenantSiteId,
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'day',
      })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });
  // AUT-3939: credit_notes.date is a calendar date, so the range is compared by calendar day, not by UTC instants.
  // Fixed closed years in which the last day and the next day are in different ISO weeks (Sunday, Monday).
  // In a shared week a wrongly counted credit note lands in an existing row, so totals and rows would match.
  const day = (year: number, monthDay: string) => `${year}-${monthDay}`;

  describe.each([
    { season: 'winter time', code: 'CN-W', first: day(2025, '11-01'), invoiced: day(2025, '11-10'), last: day(2025, '11-30'), next: day(2025, '12-01'), until: day(2025, '12-20') },
    { season: 'summer time', code: 'CN-S', first: day(2024, '06-01'), invoiced: day(2024, '06-10'), last: day(2024, '06-30'), next: day(2024, '07-01'), until: day(2024, '07-20') },
  ])('credit note dates at the range boundaries (Vienna $season)', ({ code, first, invoiced, last, next, until }) => {
    let siteId: string;

    beforeAll(async () => {
      siteId = await runWithTenantContext(tenantId, () => seedCreditedMonth(code, invoiced, last, next));
    });

    async function kpis(from: string, to: string, groupBy = 'month', path = '/api/reports/workshop-kpis') {
      const response = await request(app.getHttpServer())
        .get(path)
        .query({ siteId, from, to, groupBy })
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      return response.body as { data: KpiFigures[]; totals: KpiFigures };
    }

    it('counts a credit note of the last day in its month only, and one of the first day in the next', async () => {
      // Two invoices of 500 / 5 h; 500 / 5 h credited on the last day, 200 / 2 h on the first day after it.
      expect((await kpis(first, last)).totals).toMatchObject({ labor_net_revenue: '500.00', sold_hours: '5.00' });
      expect((await kpis(next, until)).totals).toMatchObject({ labor_net_revenue: '-200.00', sold_hours: '-2.00' });
    });

    it('includes exactly the credit note of the day for a one-day range', async () => {
      expect((await kpis(last, last)).totals).toMatchObject({ labor_net_revenue: '-500.00', sold_hours: '-5.00' });
      expect((await kpis(next, next)).totals).toMatchObject({ labor_net_revenue: '-200.00', sold_hours: '-2.00' });
    });

    it.each(['mechanic', 'week', 'month'])('keeps the total equal to the sum of the rows when grouped by %s', async (groupBy) => {
      for (const [from, to] of [[first, last], [next, until]]) {
        const { data, totals } = await kpis(from, to, groupBy, groupBy === 'mechanic' ? MECHANICS_PATH : undefined);
        expect(data.length).toBeGreaterThan(0);
        for (const field of ['labor_net_revenue', 'sold_hours'] as const) {
          const rowSum = data.reduce((sum, row) => sum + Number(row[field]), 0);
          expect(rowSum.toFixed(2)).toBe(totals[field]);
        }
      }
    });

    it('returns the same figures for the dashboard card request as for the report page', async () => {
      // Card: default route grouped by mechanic. Report page with mechanic detail: the mechanics route.
      const card = await kpis(first, last, 'mechanic');
      const page = await kpis(first, last, 'mechanic', MECHANICS_PATH);

      expect(card.totals).toMatchObject({ labor_net_revenue: '500.00', sold_hours: '5.00' });
      expect(card.totals).toEqual(page.totals);
    });
  });

  it('shows a credit note dated today in the report for today (Vienna)', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(new Date());
    const tomorrow = new Date(Date.parse(`${today}T12:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
    const siteId = await runWithTenantContext(tenantId, () => seedCreditedMonth('CN-T', today, today, tomorrow));

    const response = await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({ siteId, from: today, to: today, groupBy: 'month' })
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    // Two invoices of 500 / 5 h today, one of them credited today; the credit of tomorrow is outside.
    expect(response.body.totals).toMatchObject({ labor_net_revenue: '500.00', sold_hours: '5.00' });
  });

  /** Two issued 500 / 5 h invoices on `invoiced`, credited in full on `lastDay` and with 200 / 2 h on `nextDay`. */
  async function seedCreditedMonth(code: string, invoiced: string, lastDay: string, nextDay: string): Promise<string> {
    const { id: legalEntityId } = await prisma.legalEntity.findFirstOrThrow({ where: { tenant_id: tenantId }, select: { id: true } });
    const site = await prisma.site.create({
      data: {
        tenant_id: tenantId, legal_entity_id: legalEntityId, code, name: code,
        timezone: 'Europe/Vienna', slot_minutes: 30, holiday_country_iso: 'AT', is_active: true,
      },
    });
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: `kpi-owner-${tenantId}@test.local` }, select: { id: true } });
    await prisma.siteMembership.create({ data: { tenant_id: tenantId, user_id: owner.id, site_id: site.id, is_active: true } });
    const ownership = { tenant_id: tenantId, site_id: site.id };
    const mechanic = await prisma.employee.create({ data: { tenant_id: tenantId, name: `Mechanic ${code}`, role: 'MECHANIC' } });
    const customer = await prisma.customer.create({ data: { tenant_id: tenantId, first_name: 'Max', last_name: 'Muster' } });
    const vehicle = await prisma.vehicle.create({ data: { tenant_id: tenantId, make: 'VW', model: 'Golf', year: 2020 } });

    for (const [index, credit] of [{ date: lastDay, hours: 5 }, { date: nextDay, hours: 2 }].entries()) {
      const order = await prisma.workshopOrder.create({
        data: { ...ownership, order_number: `${code}-${index}`, vehicle_id: vehicle.id, customer_id: customer.id, mechanic_id: mechanic.id },
      });
      const task = await prisma.workshopTask.create({ data: { tenant_id: tenantId, workshop_order_id: order.id, title: 'Service' } });
      const workLine = await prisma.workshopTaskLineItem.create({
        data: { tenant_id: tenantId, workshop_task_id: task.id, type: 'LABOR', item_no: 'SERVICE', description: 'Service', quantity: 5, unit_price: 100 },
      });
      const invoiceDate = new Date(`${invoiced}T12:00:00.000Z`);
      const invoice = await prisma.invoice.create({
        data: {
          ...ownership, legal_entity_id: legalEntityId, customer_id: customer.id, workshop_order_id: order.id,
          invoice_number: `RE-${code}-${index}`, status: 'ISSUED', date: invoiceDate, due_date: invoiceDate,
          total_net: 500, total_tax: 100, total_gross: 600,
        },
      });
      const item = await prisma.invoiceItem.create({
        data: {
          tenant_id: tenantId, invoice_id: invoice.id, workshop_task_line_item_id: workLine.id,
          description: 'Service', quantity: 5, unit_price: 100, tax_rate: 20, line_total: 500,
        },
      });
      const net = credit.hours * 100;
      const creditNote = await prisma.creditNote.create({
        data: {
          ...ownership, legal_entity_id: legalEntityId, original_invoice_id: invoice.id, status: 'FINALIZED',
          date: new Date(`${credit.date}T00:00:00.000Z`), reason: 'AUT-3939',
          total_net: net, total_tax: net / 5, total_gross: net * 1.2,
        },
      });
      await prisma.creditNoteItem.create({
        data: { tenant_id: tenantId, credit_note_id: creditNote.id, original_invoice_item_id: item.id, quantity: credit.hours, snapshot: { net } },
      });
    }
    return site.id;
  }

  describe('KPI targets (AUT-1979)', () => {
    const targets = (token: string, siteId = tenantSiteId) =>
      request(app.getHttpServer())
        .get('/api/reports/workshop-kpi-targets')
        .query({ siteId })
        .set('Authorization', `Bearer ${token}`);
    const setTargets = (token: string, body: object, siteId = tenantSiteId) =>
      request(app.getHttpServer())
        .put('/api/reports/workshop-kpi-targets')
        .query({ siteId })
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    it('returns null targets before any is maintained', async () => {
      const { body } = await targets(adminToken).expect(200);
      expect(body).toEqual({
        siteId: tenantSiteId,
        utilisationTargetPercent: null,
        productivityTargetPercent: null,
      });
    });

    it('lets OWNER and ADMIN save, keep and clear targets; SALES may read but not write', async () => {
      await setTargets(adminToken, {
        utilisationTargetPercent: 85,
        productivityTargetPercent: 100,
      }).expect(200);
      const kept = await setTargets(ownerToken, {
        utilisationTargetPercent: 80,
      }).expect(200);
      expect(kept.body).toMatchObject({
        utilisationTargetPercent: '80.00',
        productivityTargetPercent: '100.00',
      });
      const read = await targets(salesToken).expect(200);
      expect(read.body.utilisationTargetPercent).toBe('80.00');
      await setTargets(salesToken, { utilisationTargetPercent: 10 }).expect(
        403,
      );
      const cleared = await setTargets(adminToken, {
        utilisationTargetPercent: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({
        utilisationTargetPercent: null,
        productivityTargetPercent: '100.00',
      });
    });

    it('denies TECH for read and write', async () => {
      await targets(techToken).expect(403);
      await setTargets(techToken, { utilisationTargetPercent: 90 }).expect(403);
    });

    it('rejects out-of-range values with WORKSHOP_KPI_TARGET_INVALID', async () => {
      const { body } = await setTargets(adminToken, {
        utilisationTargetPercent: 500,
      }).expect(400);
      expect(body.code).toBe('WORKSHOP_KPI_TARGET_INVALID');
    });

    it('isolates unauthorized and foreign sites with WORKSHOP_KPI_TARGET_SITE_NOT_FOUND', async () => {
      for (const siteId of [unassignedSiteId, foreignSiteId]) {
        const read = await targets(adminToken, siteId).expect(404);
        expect(read.body.code).toBe('WORKSHOP_KPI_TARGET_SITE_NOT_FOUND');
        await setTargets(
          adminToken,
          { utilisationTargetPercent: 90 },
          siteId,
        ).expect(404);
      }
    });
  });
  describe('productive share and role history (AUT-3943)', () => {
    // A fully elapsed week (Monday..Friday) before today, so no run date changes the expectations.
    const DAY = 86_400_000;
    const todayUtc = Date.parse(new Date().toISOString().slice(0, 10));
    const monday =
      todayUtc - (((new Date(todayUtc).getUTCDay() + 6) % 7) + 14) * DAY;
    const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const week = { from: isoDay(monday), to: isoDay(monday + 4 * DAY) };
    const ids: Record<'mechanic' | 'apprentice' | 'manager', string> = {
      mechanic: '',
      apprentice: '',
      manager: '',
    };

    type Row = {
      mechanic_id: string;
      mechanic_apprentice: boolean;
      available_hours: string;
      clocked_hours: string;
      utilisation_percent: string | null;
      attended_hours: string | null;
      presence_utilisation_percent: string | null;
      missing_attendance_days: number | null;
    };

    const weekReport = async () =>
      (
        await request(app.getHttpServer())
          .get(MECHANICS_PATH)
          .query({ siteId: tenantSiteId, ...week, groupBy: 'mechanic' })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as { data: Row[]; totals: Row };
    const rowOf = (data: Row[], id: string) =>
      data.find((row) => row.mechanic_id === id);
    const productivity = (token: string, id: string) =>
      request(app.getHttpServer())
        .get(`/api/employees/${id}/productivity`)
        .set('Authorization', `Bearer ${token}`);
    const setProductivity = (token: string, id: string, body: object) =>
      request(app.getHttpServer())
        .put(`/api/employees/${id}/productivity`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const hiredOn = new Date(monday - 28 * DAY);
        for (const [key, role] of [
          ['mechanic', 'MECHANIC'],
          ['apprentice', 'APPRENTICE'],
          ['manager', 'WORKSHOP_MANAGER'],
        ] as const) {
          const employee = await seedTestEmployee(prisma, {
            tenantId,
            name: `KPI ${key}`,
            role,
            hiredOn,
          });
          ids[key] = employee.id;
        }
        await prisma.employeeWorkSchedule.updateMany({
          where: {
            tenant_id: tenantId,
            employee_id: { in: Object.values(ids) },
          },
          data: { site_id: tenantSiteId },
        });
        const customer = await prisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Kpi',
            last_name: 'History',
            address_street: 'Teststraße 1',
            address_zip: '1010',
            address_city: 'Wien',
            address_country: 'AT',
            email: `kpi-history-${tenantId}@test.local`,
            type: 'PRIVATE',
          },
        });
        const vehicle = await prisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customer.id,
            make: 'VW',
            model: 'Golf',
            year: 2023,
            vin: `VIN-KPI-${Date.now()}`,
          },
        });
        const order = await prisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            order_number: `WO-KPI-${Date.now()}`,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            site_id: tenantSiteId,
            odometer: 1000,
            fuel_level: 50,
            status: 'IN_PROGRESS',
          },
        });
        const task = await prisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: 'Service',
            status: 'IN_PROGRESS',
          },
        });
        // Attendance 07:00-15:00 UTC on that Monday for the mechanic and the apprentice.
        for (const employeeId of [ids.mechanic, ids.apprentice]) {
          await prisma.attendanceEvent.createMany({
            data: [
              { type: 'CLOCK_IN' as const, hour: 7 },
              { type: 'CLOCK_OUT' as const, hour: 15 },
            ].map(({ type, hour }) => ({
              tenant_id: tenantId,
              employee_id: employeeId,
              type,
              occurred_at: new Date(monday + hour * 3_600_000),
            })),
          });
        }
        // 08:00-10:00 UTC on the Monday of the week, for each of the three.
        for (const employeeId of Object.values(ids)) {
          await prisma.laborEntry.create({
            data: {
              tenant_id: tenantId,
              workshop_task_id: task.id,
              employee_id: employeeId,
              started_at: new Date(monday + 8 * 3_600_000),
              ended_at: new Date(monday + 10 * 3_600_000),
            },
          });
        }
      });
    });

    it('shows apprentice and workshop manager time, counts the apprentice at 50 percent', async () => {
      const { data, totals } = await weekReport();
      const mechanic = rowOf(data, ids.mechanic)!;
      const apprentice = rowOf(data, ids.apprentice)!;
      const manager = rowOf(data, ids.manager)!;
      expect(Number(mechanic.available_hours)).toBeGreaterThan(0);
      expect(Number(apprentice.available_hours)).toBeCloseTo(
        Number(mechanic.available_hours) / 2,
        1,
      );
      expect(apprentice.mechanic_apprentice).toBe(true);
      // Attendance counts in full on productive days: 2 h clocked of 8 h present.
      for (const row of [mechanic, apprentice]) {
        expect(row).toMatchObject({
          attended_hours: '8.00',
          presence_utilisation_percent: '25.00',
          missing_attendance_days: 4,
        });
      }
      expect(manager).toMatchObject({
        clocked_hours: '2.00',
        available_hours: '0.00',
        utilisation_percent: null,
      });
      expect(manager).toMatchObject({
        attended_hours: null,
        missing_attendance_days: null,
      });
      expect(totals.clocked_hours).toBe('6.00');
      // The manager's 2 h are in the sum but not in the utilisation.
      expect(Number(totals.utilisation_percent)).toBeCloseTo(
        (4 / Number(totals.available_hours)) * 100,
        1,
      );
    });

    it('keeps a closed week unchanged after a role change', async () => {
      const before = await weekReport();
      await request(app.getHttpServer())
        .patch(`/api/employees/${ids.mechanic}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'SERVICE_ADVISOR' })
        .expect(200);
      const after = await weekReport();
      expect(rowOf(after.data, ids.mechanic)).toMatchObject({
        attended_hours: '8.00',
        missing_attendance_days: 4,
      });
      expect(after.data).toEqual(before.data);
      expect(after.totals).toEqual(before.totals);
      const { body } = await productivity(adminToken, ids.mechanic).expect(200);
      expect(body.currentPercent).toBe(0);
      expect(body.entries[0]).toEqual({
        effectiveFrom: null,
        productivePercent: 100,
        role: 'MECHANIC',
      });
    });

    it('applies a manual share from its date on', async () => {
      const { body } = await setProductivity(adminToken, ids.manager, {
        effectiveFrom: week.from,
        productivePercent: 100,
      }).expect(200);
      expect(body.currentPercent).toBe(100);
      const { data } = await weekReport();
      expect(Number(rowOf(data, ids.manager)!.available_hours)).toBeGreaterThan(
        0,
      );
    });

    it('guards the setting by role and tenant and validates the share', async () => {
      await productivity(techToken, ids.mechanic).expect(403);
      await setProductivity(techToken, ids.mechanic, {
        effectiveFrom: week.from,
        productivePercent: 0,
      }).expect(403);
      await setProductivity(adminToken, ids.mechanic, {
        effectiveFrom: week.from,
        productivePercent: 101,
      }).expect(400);
      await setProductivity(adminToken, ids.mechanic, {
        effectiveFrom: 'x',
        productivePercent: 10,
      }).expect(400);
      const foreign = await runWithTenantContext(foreignTenantId, () =>
        seedTestEmployee(prisma, {
          tenantId: foreignTenantId,
          name: 'Foreign',
          role: 'MECHANIC',
        }),
      );
      await productivity(adminToken, foreign.id).expect(404);
      await setProductivity(adminToken, foreign.id, {
        effectiveFrom: week.from,
        productivePercent: 0,
      }).expect(404);
    });
  });
});
