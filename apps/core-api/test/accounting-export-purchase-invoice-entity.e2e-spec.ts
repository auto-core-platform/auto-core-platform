import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { seedDeAccountingExportProfile } from './accounting-export-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const READINESS_PATH = '/api/finance/accounting-export-readiness';
// Fixed March 2026 scenario: the period and the bill date are built from the same parts.
const day = (month: number, date: number) =>
  new Date(Date.UTC(2026, month - 1, date));
const iso = (value: Date) => value.toISOString().slice(0, 10);
const PERIOD = { dateFrom: iso(day(3, 1)), dateTo: iso(day(3, 31)) };

type Row = {
  id: string;
  kind: string;
  vendorId: string | null;
  blockers: { code: string }[];
};

/**
 * AUT-2882: incoming bills of a tenant with two legal entities. A bill with a stored
 * entity shows at exactly that entity; a bill without order and without entity shows
 * as "legal entity missing" instead of vanishing; assigning the entity clears it.
 */
describe('Accounting export readiness: purchase invoices with two legal entities (AUT-2882 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult;
  let token: string;
  let otherToken: string;
  let entityA: string;
  let entityB: string;
  let billAssigned: string;
  let billUnassigned: string;

  async function createBill(
    vendorId: string,
    number: string,
    legalEntityId: string | null,
  ) {
    const bill = await tenantPrisma.purchaseInvoice.create({
      data: {
        tenant_id: tenant.tenantId,
        vendor_id: vendorId,
        vendor_invoice_number: number,
        invoice_number: `ER-${number}`,
        status: 'POSTED',
        invoice_date: day(3, 10),
        due_date: day(4, 10),
        total_amount: 120,
        legal_entity_id: legalEntityId,
        lines: {
          create: [
            {
              tenant_id: tenant.tenantId,
              description: 'Miete März',
              quantity: 1,
              unit_price: 100,
              tax_rate: 20,
              line_total: 120,
            },
          ],
        },
      },
    });
    return bill.id;
  }

  async function readiness(legalEntityId: string, bearer = token) {
    const response = await request(app.getHttpServer())
      .get(READINESS_PATH)
      .query({ legalEntityId, ...PERIOD })
      .set('Authorization', `Bearer ${bearer}`)
      .expect(200);
    return (response.body.data as Row[]).filter(
      (row) => row.kind === 'PURCHASE_INVOICE',
    );
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
    tenant = await createTestTenant(prisma, 'aut2882a');
    otherTenant = await createTestTenant(prisma, 'aut2882b');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    token = createTestAuthToken(authService, tenant);
    otherToken = createTestAuthToken(authService, otherTenant);

    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
      select: { id: true },
    });
    const entityIds: string[] = [];
    for (const [code, name] of [
      ['AUT2882-A', 'Werkstatt GmbH'],
      ['AUT2882-B', 'Autohaus GmbH'],
    ]) {
      const entity = await tenantPrisma.legalEntity.create({
        data: {
          tenant_id: tenant.tenantId,
          name,
          country_iso: 'DE',
          is_active: true,
        },
      });
      const site = await tenantPrisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: entity.id,
          code,
          name,
          timezone: 'Europe/Berlin',
          holiday_country_iso: 'DE',
          is_active: true,
        },
      });
      await tenantPrisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: user.id,
          site_id: site.id,
          is_active: true,
        },
      });
      await seedDeAccountingExportProfile(prisma, tenant.tenantId, entity.id, {
        isEnabled: true,
      });
      if (entityIds.length === 0) {
        // Assigning a bill checks the VAT country of the active site.
        await prisma.user.update({
          where: { id: user.id },
          data: { active_site_id: site.id },
        });
      }
      entityIds.push(entity.id);
    }
    [entityA, entityB] = entityIds;

    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Vermieter KG',
        email: `vermieter-${Date.now()}@example.com`,
        account_number: '70001',
      },
    });
    billAssigned = await createBill(vendor.id, 'MIETE-A', entityB);
    billUnassigned = await createBill(vendor.id, 'STROM-X', null);
  });

  afterAll(async () => {
    await tenantPrisma.purchaseInvoice.deleteMany();
    await tenantPrisma.vendor.deleteMany();
    await teardownTestApp(app, prisma);
  });

  it('shows a bill with a stored entity at exactly that entity', async () => {
    const atA = await readiness(entityA);
    const atB = await readiness(entityB);
    expect(atA.map((row) => row.id)).not.toContain(billAssigned);
    expect(atB.map((row) => row.id)).toContain(billAssigned);
  });

  it('shows a bill without entity and without order as "legal entity missing" at every entity', async () => {
    for (const entityId of [entityA, entityB]) {
      const rows = await readiness(entityId);
      const row = rows.find((entry) => entry.id === billUnassigned);
      expect(row?.blockers.map((blocker) => blocker.code)).toContain(
        'MISSING_LEGAL_ENTITY',
      );
    }
  });

  it('refuses a legal entity of another tenant when assigning', async () => {
    const foreign = await createTenantAwarePrisma(
      prisma,
      otherTenant.tenantId,
    ).legalEntity.create({
      data: {
        tenant_id: otherTenant.tenantId,
        name: 'Fremd GmbH',
        country_iso: 'DE',
        is_active: true,
      },
    });
    await request(app.getHttpServer())
      .patch(`/api/purchase-invoices/${billUnassigned}/legal-entity`)
      .set('Authorization', `Bearer ${token}`)
      .send({ legalEntityId: foreign.id })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/api/purchase-invoices/${billUnassigned}/legal-entity`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ legalEntityId: foreign.id })
      .expect(404);
    await createTenantAwarePrisma(
      prisma,
      otherTenant.tenantId,
    ).legalEntity.delete({ where: { id: foreign.id } });
  });

  it('moves the bill to one entity once it is assigned', async () => {
    await request(app.getHttpServer())
      .patch(`/api/purchase-invoices/${billUnassigned}/legal-entity`)
      .set('Authorization', `Bearer ${token}`)
      .send({ legalEntityId: entityA })
      .expect(200);

    const atA = (await readiness(entityA)).find(
      (row) => row.id === billUnassigned,
    );
    const atB = await readiness(entityB);
    expect(atA?.blockers.map((blocker) => blocker.code)).not.toContain(
      'MISSING_LEGAL_ENTITY',
    );
    expect(atB.map((row) => row.id)).not.toContain(billUnassigned);
  });

  it('rechecks every bill of the vendor once the creditor account is saved (AUT-2890)', async () => {
    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Teilehandel KG',
        email: `teile-${Date.now()}@example.com`,
        account_number: 'VEND-BOS',
      },
    });
    const bills = [
      await createBill(vendor.id, 'TEILE-1', entityA),
      await createBill(vendor.id, 'TEILE-2', entityA),
    ];
    const rowsOfVendor = async () =>
      (await readiness(entityA)).filter((row) => bills.includes(row.id));
    const before = await rowsOfVendor();
    expect(before).toHaveLength(2);
    for (const row of before) {
      expect(row.vendorId).toBe(vendor.id);
      expect(row.blockers.map((blocker) => blocker.code)).toContain(
        'MISSING_CREDITOR_ACCOUNT',
      );
    }

    await request(app.getHttpServer())
      .put(`/api/vendors/${vendor.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ accountNumber: '70002' })
      .expect(200);

    for (const row of await rowsOfVendor()) {
      expect(row.blockers.map((blocker) => blocker.code)).not.toContain(
        'MISSING_CREDITOR_ACCOUNT',
      );
    }
  });
});
