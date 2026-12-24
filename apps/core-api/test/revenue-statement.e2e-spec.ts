import type { INestApplication } from '@nestjs/common';
import { CreditNoteStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PATH = '/api/finance/revenue-report';

describe('Revenue report API (e2e, AUT-4415)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let admin: string;
  let accounting: string;
  let sales: string;
  let otherSiteId: string;
  let siteId: string;

  const get = (query: Record<string, string> = {}, auth = admin) =>
    request(app.getHttpServer())
      .get(PATH)
      .query(query)
      .set('Authorization', auth);

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut4415-revenue');
    const other = await createTestTenant(base, 'aut4415-other');
    const prisma = createTenantAwarePrisma(base, tenant.tenantId);
    const fixture = await bankFixture(prisma, tenant.tenantId);
    siteId = fixture.site.id;
    otherSiteId = (
      await createTenantAwarePrisma(base, other.tenantId).site.findFirstOrThrow(
        {
          where: { tenant_id: other.tenantId },
        },
      )
    ).id;

    const invoice = async (number: string, gross: number, data = {}) => {
      const created = await fixture.invoice(number, gross);
      return prisma.invoice.update({
        where: { id: created.id },
        data: {
          total_net: gross / 1.2,
          total_tax: gross - gross / 1.2,
          items: {
            create: {
              tenant_id: tenant.tenantId,
              description: number,
              quantity: 1,
              unit_price: gross / 1.2,
              tax_rate: 20,
            },
          },
          ...data,
        },
        include: { items: true },
      });
    };
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: 'WO-4415',
        vehicle_id: vehicle.id,
      },
    });
    const sale = await prisma.vehicleSale.create({
      data: {
        tenant_id: tenant.tenantId,
        sale_number: 'VS-4415',
        vehicle_id: vehicle.id,
        customer_id: (await prisma.customer.findFirstOrThrow()).id,
        sale_price: 12000,
      },
    });
    await invoice('RE-WORKSHOP', 120, { workshop_order_id: order.id });
    await invoice('RE-CAR', 12000, { vehicle_sale_id: sale.id });
    const counter = await invoice('RE-COUNTER', 60);
    await prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        site_id: siteId,
        original_invoice_id: counter.id,
        status: CreditNoteStatus.FINALIZED,
        credit_number: 'GS-4415',
        date: new Date(`${viennaToday()}T00:00:00.000Z`),
        reason: 'Return',
        total_net: 10,
        total_tax: 2,
        total_gross: 12,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            original_invoice_item_id: counter.items[0].id,
            quantity: 1,
            snapshot: { net: '10.00', tax: '2.00', gross: '12.00' },
          },
        },
      },
    });

    const auth = app.get(AuthService);
    admin = `Bearer ${createTestAuthToken(auth, tenant)}`;
    const memberBearer = async (role: 'ACCOUNTING' | 'SALES') => {
      await createMemberBearer(base, auth, tenant, role);
      // createMemberBearer authenticates as the fixture admin (`sub`); re-sign for the member itself.
      const uid = `e2e-${role.toLowerCase()}-${tenant.tenantId}`;
      const user = await base.user.findFirstOrThrow({
        where: { firebaseUid: uid },
      });
      await prisma.siteMembership.create({
        data: { tenant_id: tenant.tenantId, site_id: siteId, user_id: user.id },
      });
      return `Bearer ${createTestAuthToken(auth, tenant, {
        sub: uid,
        email: `${role.toLowerCase()}-${tenant.tenantId}@example.com`,
        role,
      })}`;
    };
    accounting = await memberBearer('ACCOUNTING');
    sales = await memberBearer('SALES');
  });

  afterAll(async () => teardownTestApp(app, base));

  it('totals a day with a workshop, counter and car invoice and a credit note', async () => {
    const today = viennaToday();
    const { body } = await get(
      { from: today, to: today, site_id: siteId },
      accounting,
    ).expect(200);

    expect(body.totals).toEqual({
      net: '10140.00',
      vat: '2028.00',
      gross: '12168.00',
    });
    expect(body.credited.gross).toBe('-12.00');
    expect(body.by_source.map((row: { gross: string }) => row.gross)).toEqual([
      '120.00',
      '12000.00',
      '48.00',
    ]);
    expect(body.documents).toHaveLength(4);
    expect(body.documents).toContainEqual(
      expect.objectContaining({
        number: 'GS-4415',
        date: today,
        customer_name: 'Max Muster',
        gross: '-12.00',
      }),
    );
  });

  it('returns zero totals and no documents for a period without documents', async () => {
    // Every fixture document is from today, so a day long before it is empty.
    const past = addDays(viennaToday(), -400);
    const { body } = await get({
      from: past,
      to: past,
      site_id: siteId,
    }).expect(200);
    expect(body.totals).toEqual({ net: '0.00', vat: '0.00', gross: '0.00' });
    expect(body.documents).toEqual([]);
  });

  it('refuses SALES, a site of another tenant and an impossible date', async () => {
    await get({ site_id: siteId }, sales).expect(403);
    await get({ site_id: otherSiteId }).expect(404);
    // February never has 30 days, whatever the year.
    const impossible = `${viennaToday().slice(0, 4)}-02-30`;
    await get({ from: impossible, site_id: siteId }).expect(400);
  });
});
