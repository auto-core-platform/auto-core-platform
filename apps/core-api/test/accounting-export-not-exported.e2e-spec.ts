import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const PATH = '/api/finance/accounting-export-not-exported';
const MONTH = '2026-03';

type Row = {
  month: string;
  kind: string;
  count: number;
  total: string | null;
  withoutCostCount: number;
  mark: { markedByName: string | null; markedAt: string } | null;
};
type Item = {
  id: string;
  reference: string;
  quantity: string | null;
  amount: string | null;
};

describe('Accounting export: events that are not exported (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let owner: string;
  let otherOwner: string;
  let accounting: string;
  let sales: string;
  let tech: string;
  let entityId: string;
  let secondEntityId: string;
  let siteId: string;
  let locationId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(prisma, 'aut4527a');
    other = await createTestTenant(prisma, 'aut4527b');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherOwner = `Bearer ${createTestAuthToken(auth, other)}`;
    accounting = await createMemberBearer(prisma, auth, tenant, 'ACCOUNTING');
    sales = await createMemberBearer(prisma, auth, tenant, 'SALES');
    tech = await createMemberBearer(prisma, auth, tenant, 'TECH');

    const createEntity = (name: string) =>
      tenantPrisma.legalEntity.create({
        data: {
          tenant_id: tenant.tenantId,
          name,
          country_iso: 'AT',
          is_active: true,
        },
      });
    entityId = (await createEntity('AUT-4527 first company')).id;
    secondEntityId = (await createEntity('AUT-4527 second company')).id;
    siteId = (
      await tenantPrisma.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: entityId,
          code: 'A4527',
          name: 'Workshop',
          timezone: 'Europe/Vienna',
          holiday_country_iso: 'AT',
          is_active: true,
        },
      })
    ).id;
    const users = await prisma.user.findMany({
      where: {
        memberships: {
          some: { tenant_id: tenant.tenantId, role: 'ACCOUNTING' },
        },
      },
      select: { id: true },
    });
    await tenantPrisma.siteMembership.createMany({
      data: users.map((user) => ({
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      })),
    });
    locationId = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          code: `L-${randomUUID().slice(0, 8)}`,
          name: 'Warehouse',
          type: 'warehouse',
        },
      })
    ).id;
    itemId = (
      await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `BRK-${randomUUID().slice(0, 8)}`,
          name: 'Brake Disc',
          cost_price: 20,
          retail_price: 40,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await tenantPrisma.accountingManualBooking.deleteMany({});
    await tenantPrisma.accountingExport.deleteMany({});
    await clearMovements();
    await teardownTestApp(app, prisma);
  });

  beforeEach(async () => {
    await tenantPrisma.accountingManualBooking.deleteMany({});
    await tenantPrisma.accountingExport.deleteMany({});
    await clearMovements();
  });

  // The stock ledger refuses deletes.
  function clearMovements() {
    return prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "inventory_transactions" CASCADE',
    );
  }

  function book(quantity: number, costBasis: number | null, day = '15') {
    return tenantPrisma.inventoryTransaction.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        item_id: itemId,
        location_id: locationId,
        quantity,
        cost_basis: costBasis,
        type: 'ADJUSTMENT',
        createdAt: new Date(`${MONTH}-${day}T12:00:00.000Z`),
      },
    });
  }

  function summary(token: string, legalEntityId = entityId) {
    return request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', token)
      .query({
        legalEntityId,
        dateFrom: `${MONTH}-01`,
        dateTo: `${MONTH}-31`,
      });
  }

  const target = (legalEntityId = entityId) => ({
    legalEntityId,
    month: MONTH,
    kind: 'STOCK_CORRECTION_NO_COST',
  });

  it('lists a correction without a cost with part, quantity and no cost', async () => {
    const correction = await book(-2, null);

    const rows = await summary(accounting).expect(200);
    expect(rows.body as Row[]).toEqual([
      {
        month: MONTH,
        kind: 'STOCK_CORRECTION_NO_COST',
        count: 1,
        total: null,
        withoutCostCount: 1,
        mark: null,
      },
    ]);
    const items = await request(app.getHttpServer())
      .get(`${PATH}/items`)
      .set('Authorization', accounting)
      .query(target())
      .expect(200);
    expect(items.body as Item[]).toEqual([
      expect.objectContaining({
        id: correction.id,
        reference: expect.stringContaining('Brake Disc') as string,
        quantity: '-2',
        amount: null,
      }),
    ]);
  });

  it('shows nothing missing for a month with only exported kinds', async () => {
    await book(-2, 20);

    const rows = await summary(accounting).expect(200);

    expect(rows.body).toEqual([]);
  });

  it('never lists an exported event', async () => {
    const correction = await book(-1, null);
    await tenantPrisma.accountingExport.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: entityId,
        date_from: new Date(`${MONTH}-01`),
        date_to: new Date(`${MONTH}-31`),
        profile_snapshot: {},
        document_manifest: [
          {
            kind: 'STOCK_ADJUSTMENT',
            id: correction.id,
            number: 'x',
            date: `${MONTH}-15`,
            snapshotHash: 'h',
          },
        ],
        site_ids: [siteId],
        file_bytes: Buffer.from('x'),
        file_sha256: 'x',
        byte_length: 1,
        row_count: 1,
        document_count: 1,
        idempotency_key: randomUUID(),
        request_hash: 'x',
      },
    });

    const rows = await summary(accounting).expect(200);

    expect(rows.body).toEqual([]);
  });

  it('keeps the first mark with user and date, and can take it back', async () => {
    await book(-1, null);
    const put = () =>
      request(app.getHttpServer())
        .put(`${PATH}/mark`)
        .set('Authorization', accounting)
        .send(target())
        .expect(204);
    await put();
    const [first] = (await summary(accounting).expect(200)).body as Row[];
    await put();
    const [second] = (await summary(accounting).expect(200)).body as Row[];

    expect(first.mark?.markedByName).toContain('accounting-');
    expect(second.mark).toEqual(first.mark);

    await request(app.getHttpServer())
      .delete(`${PATH}/mark`)
      .set('Authorization', accounting)
      .query(target())
      .expect(204);
    const [after] = (await summary(accounting).expect(200)).body as Row[];
    expect(after.mark).toBeNull();
  });

  it('keeps company and tenant data apart', async () => {
    await book(-1, null);

    const secondCompany = await summary(accounting, secondEntityId).expect(200);
    expect(secondCompany.body).toEqual([]);
    await summary(otherOwner).expect(404);
    await request(app.getHttpServer())
      .put(`${PATH}/mark`)
      .set('Authorization', otherOwner)
      .send(target())
      .expect(404);
  });

  it('refuses a partial list to a user without the contributing site', async () => {
    await book(-1, null);

    await summary(owner).expect(403);
    await request(app.getHttpServer())
      .put(`${PATH}/mark`)
      .set('Authorization', owner)
      .send(target())
      .expect(403);
    await request(app.getHttpServer())
      .delete(`${PATH}/mark`)
      .set('Authorization', owner)
      .query(target())
      .expect(403);
  });

  it.each([
    ['SALES', () => sales],
    ['TECH', () => tech],
  ])('refuses %s', async (_role, token) => {
    await summary(token()).expect(403);
    await request(app.getHttpServer())
      .get(`${PATH}/list`)
      .set('Authorization', token())
      .query({
        legalEntityId: entityId,
        dateFrom: `${MONTH}-01`,
        dateTo: `${MONTH}-31`,
      })
      .expect(403);
    await request(app.getHttpServer())
      .get(`${PATH}/control-sums`)
      .set('Authorization', token())
      .query({
        legalEntityId: entityId,
        dateFrom: `${MONTH}-01`,
        dateTo: `${MONTH}-31`,
      })
      .expect(403);
    await request(app.getHttpServer())
      .get(`${PATH}/items`)
      .set('Authorization', token())
      .query(target())
      .expect(403);
    await request(app.getHttpServer())
      .put(`${PATH}/mark`)
      .set('Authorization', token())
      .send(target())
      .expect(403);
    await request(app.getHttpServer())
      .delete(`${PATH}/mark`)
      .set('Authorization', token())
      .query(target())
      .expect(403);
  });
});
