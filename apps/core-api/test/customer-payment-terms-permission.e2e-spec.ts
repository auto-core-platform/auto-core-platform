import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

jest.setTimeout(120000);

type Role = 'OWNER' | 'ADMIN' | 'SALES' | 'ACCOUNTING' | 'TECH';
const FORBIDDEN_TERMS = 'CUSTOMER_PAYMENT_TERMS_FORBIDDEN';
const DAY_MS = 24 * 60 * 60 * 1000;

/** AUT-2827: accounting, admin and owner change payment terms; sales only reads them. */
describe('Customer payment terms permission (e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  const bearers = {} as Record<Role, string>;

  const http = () => request(app.getHttpServer());
  const patchTerms = (role: Role, body: object, id = suite.buyerId) =>
    http()
      .patch(`/api/customers/${id}/payment-terms`)
      .set('Authorization', bearers[role])
      .send(body);
  const patchCustomer = (role: Role, body: object) =>
    http()
      .patch(`/api/customers/${suite.buyerId}`)
      .set('Authorization', bearers[role])
      .send(body);
  const storedBuyer = () =>
    suite.prisma.customer.findFirstOrThrow({
      where: { id: suite.buyerId, tenant_id: suite.tenantId },
    });

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    app = suite.app;
    bearers.OWNER = `Bearer ${suite.authToken}`;
    const tenant = {
      tenantId: suite.tenantId,
      firebaseUid: `e2e-user-${suite.tenantId}`,
      email: '',
      role: TenantMemberRole.OWNER,
    };
    const { active_site_id } = await suite.basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    for (const role of ['ADMIN', 'SALES', 'ACCOUNTING', 'TECH'] as const) {
      const token = await createRoleBearer(
        app,
        suite.basePrisma,
        tenant,
        active_site_id as string,
        role,
      );
      bearers[role] = `Bearer ${token}`;
    }
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)(
    '%s changes days and text',
    async (role) => {
      const days = { OWNER: 7, ADMIN: 14, ACCOUNTING: 21 }[role];
      const res = await patchTerms(role, {
        payment_terms_days: days,
        payment_terms_text: ` Netto ${days} `,
      }).expect(200);
      expect(res.body).toMatchObject({
        payment_terms_days: days,
        payment_terms_text: `Netto ${days}`,
      });
    },
  );

  it.each(['SALES', 'TECH'] as const)(
    '%s is refused on the payment-terms route and nothing changes',
    async (role) => {
      const before = await storedBuyer();
      await patchTerms(role, { payment_terms_days: 90 }).expect(403);
      expect((await storedBuyer()).payment_terms_days).toBe(
        before.payment_terms_days,
      );
    },
  );

  it.each([{ payment_terms_days: 90 }, { payment_terms_text: 'Netto 90' }])(
    'refuses SALES changing %j on the customer route with its own code',
    async (body) => {
      const before = await storedBuyer();
      const res = await patchCustomer('SALES', body).expect(403);
      expect(res.body.code).toBe(FORBIDDEN_TERMS);
      const after = await storedBuyer();
      expect(after.payment_terms_days).toBe(before.payment_terms_days);
      expect(after.payment_terms_text).toBe(before.payment_terms_text);
    },
  );

  it('lets SALES read the terms and save other fields with unchanged terms', async () => {
    const before = await storedBuyer();
    const read = await http()
      .get(`/api/customers/${suite.buyerId}`)
      .set('Authorization', bearers.SALES)
      .expect(200);
    expect(read.body.payment_terms_days).toBe(before.payment_terms_days);
    await patchCustomer('SALES', {
      phone: '+43 660 1111111',
      payment_terms_days: before.payment_terms_days,
      payment_terms_text: before.payment_terms_text,
    }).expect(200);
  });

  it('refuses SALES creating a customer with own terms and creates none', async () => {
    const body = { first_name: 'Ninety', last_name: 'Days' };
    const res = await http()
      .post('/api/customers')
      .set('Authorization', bearers.SALES)
      .send({ ...body, payment_terms_days: 90 })
      .expect(403);
    expect(res.body.code).toBe(FORBIDDEN_TERMS);
    expect(
      await suite.prisma.customer.count({
        where: { tenant_id: suite.tenantId, ...body },
      }),
    ).toBe(0);
    await http()
      .post('/api/customers')
      .set('Authorization', bearers.SALES)
      .send(body)
      .expect(201);
  });

  it('refuses SALES a merge that would take over other payment terms', async () => {
    const createRecord = (days: number) =>
      suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          first_name: 'Merge',
          last_name: `Terms ${days}`,
          payment_terms_days: days,
        },
      });
    const source = await createRecord(90);
    const target = await createRecord(14);
    const merge = (side: 'source' | 'target') =>
      http()
        .post(`/api/customers/${source.id}/merge`)
        .set('Authorization', bearers.SALES)
        .send({
          targetCustomerId: target.id,
          fieldSources: { paymentTerms: side },
        });
    const storedDays = async () =>
      (
        await suite.prisma.customer.findFirstOrThrow({
          where: { id: target.id, tenant_id: suite.tenantId },
        })
      ).payment_terms_days;

    const res = await merge('source').expect(403);
    expect(res.body.code).toBe(FORBIDDEN_TERMS);
    expect(await storedDays()).toBe(14);
    await merge('target').expect(200);
    expect(await storedDays()).toBe(14);
  });

  it('keeps the target terms when SALES merges without choosing a side', async () => {
    const createRecord = (name: string, days: number | null) =>
      suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          first_name: 'Default',
          last_name: name,
          payment_terms_days: days,
        },
      });
    const source = await createRecord('Source', 30);
    const target = await createRecord('Target', null);

    const preview = await http()
      .get(`/api/customers/${source.id}/merge/preview`)
      .query({ targetCustomerId: target.id })
      .set('Authorization', bearers.SALES)
      .expect(200);
    expect(preview.body.defaultFieldSources.paymentTerms).toBe('target');

    await http()
      .post(`/api/customers/${source.id}/merge`)
      .set('Authorization', bearers.SALES)
      .send({ targetCustomerId: target.id })
      .expect(200);
    const merged = await suite.prisma.customer.findFirstOrThrow({
      where: { id: target.id, tenant_id: suite.tenantId },
    });
    expect(merged.payment_terms_days).toBeNull();
  });

  it('gives ACCOUNTING no other customer write', async () => {
    const before = await storedBuyer();
    await patchCustomer('ACCOUNTING', { phone: '+43 1 999' }).expect(403);
    await patchCustomer('ACCOUNTING', { payment_terms_days: 30 }).expect(403);
    await patchTerms('ACCOUNTING', {
      payment_terms_days: 30,
      phone: '+43 1 999',
    }).expect(400);
    await http()
      .post('/api/customers')
      .set('Authorization', bearers.ACCOUNTING)
      .send({ first_name: 'No', last_name: 'Create' })
      .expect(403);
    const after = await storedBuyer();
    expect(after.phone).toBe(before.phone);
    expect(after.payment_terms_days).toBe(before.payment_terms_days);
  });

  it('answers 404 for a customer of another tenant and keeps its terms', async () => {
    const other = createTenantAwarePrisma(
      suite.basePrisma,
      suite.otherTenantId,
    );
    const foreign = await other.customer.create({
      data: {
        tenant_id: suite.otherTenantId,
        first_name: 'Foreign',
        last_name: 'Customer',
      },
    });
    await patchTerms(
      'ACCOUNTING',
      { payment_terms_days: 30 },
      foreign.id,
    ).expect(404);
    const stored = await other.customer.findFirstOrThrow({
      where: { id: foreign.id, tenant_id: suite.otherTenantId },
    });
    expect(stored.payment_terms_days).toBeNull();
  });

  it('writes the change of ACCOUNTING to the customer change history', async () => {
    await patchTerms('OWNER', {
      payment_terms_days: 10,
      payment_terms_text: 'Netto 10',
    }).expect(200);
    await patchTerms('ACCOUNTING', {
      payment_terms_days: 45,
      payment_terms_text: 'Netto 45',
    }).expect(200);

    const res = await http()
      .get(
        `/api/audit-logs?entityType=Customer&entityId=${suite.buyerId}&limit=1`,
      )
      .set('Authorization', bearers.OWNER)
      .expect(200);
    const [entry] = res.body.data as Array<Record<string, unknown>>;
    expect(entry).toMatchObject({
      action: 'UPDATE',
      actorRole: 'ACCOUNTING',
      after: { payment_terms_days: 45 },
    });
    expect(entry.changedFields).toEqual(
      expect.arrayContaining(['payment_terms_days', 'payment_terms_text']),
    );
  });

  it('uses the 30 days set by ACCOUNTING for the due date of the next invoice', async () => {
    await patchTerms('ACCOUNTING', { payment_terms_days: 30 }).expect(200);
    const { received } = await suite.createAndReceive({
      vin: vin('PT1'),
      sellerType: 'VENDOR',
    });
    const sale = await http()
      .post('/api/vehicle-sales')
      .set('Authorization', bearers.OWNER)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 12000,
      })
      .expect(201);
    const finalized = await http()
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', bearers.OWNER)
      .expect(201);

    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id, tenant_id: suite.tenantId },
    });
    const days = Math.round(
      (invoice.due_date.getTime() - invoice.date.getTime()) / DAY_MS,
    );
    expect(days).toBe(30);
  });
});
