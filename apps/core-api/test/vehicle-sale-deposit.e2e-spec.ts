import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { sendWhileIssueHoldsSite } from './helpers/lock-order.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4444: a deposit paid on a reservation reduces what is open on the sale invoice. */
describe('Vehicle sale reservation deposit (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let owner: string;
  let accounting: string;
  let sales: string;
  let vendorId: string;
  let buyerId: string;
  let vinCounter = 0;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    installFakeInvoiceArchiveStorage(app);
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'vehicle-deposit');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
    // createMemberBearer authenticates as the fixture admin (`sub`); re-sign for the member itself.
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const memberBearer = async (role: 'ACCOUNTING' | 'SALES') => {
      await createMemberBearer(basePrisma, auth, tenant, role);
      const user = await basePrisma.user.findUniqueOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
      });
      await prisma.siteMembership.create({
        data: { tenant_id: tenantId, site_id: siteId, user_id: user.id },
      });
      return `Bearer ${createTestAuthToken(auth, tenant, {
        sub: user.firebaseUid!,
        email: user.email,
        role,
      })}`;
    };
    accounting = await memberBearer('ACCOUNTING');
    sales = await memberBearer('SALES');

    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Demo Vehicle Vendor',
        email: 'vendor-deposit@test.invalid',
        account_number: 'VC-DEPOSIT',
      },
    });
    vendorId = vendor.id;
    const buyer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: 'Buyer',
        type: 'PRIVATE',
        address_street: 'Musterweg 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    buyerId = buyer.id;
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      includeVehicleMargin: true,
    });
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      create: {
        tenant_id: tenantId,
        dunning_enabled: true,
        workshop_order_prefix: 'WO-',
      },
      update: { dunning_enabled: true },
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await basePrisma.$executeRawUnsafe(
        'DELETE FROM "invoice_brand_asset_references" WHERE "tenant_id" = $1',
        tenantId,
      );
      await prisma.documentBrandProfile.deleteMany();
      await prisma.documentBrandAsset.deleteMany();
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const http = () => request(app.getHttpServer());

  async function stockVehicle(): Promise<string> {
    vinCounter += 1;
    const created = await http()
      .post('/api/vehicle-purchases')
      .set('Authorization', owner)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: `WVWDEPSAT${String(vinCounter).padStart(8, '0')}`,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 5000,
      })
      .expect(201);
    const received = await http()
      .post(`/api/vehicle-purchases/${created.body.id}/receive`)
      .set('Authorization', owner)
      .expect(201);
    return received.body.vehicle_id as string;
  }

  const patch = (vehicleId: string, body: Record<string, unknown>) =>
    http()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .send(body);

  async function reserve(
    vehicleId: string,
    deposit: Record<string, unknown> = {},
  ) {
    return patch(vehicleId, {
      reserved_for_customer_id: buyerId,
      reservation_deposit: 300,
      reservation_deposit_method: 'BANK_TRANSFER',
      ...deposit,
    }).expect(200);
  }

  it('moves a car to another lot with its deposit while an invoice is issued at the same site', async () => {
    const vehicleId = await stockVehicle();
    const { location_id: from } = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const lot = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'DEPOSIT-LOT',
        name: 'Second Vehicle Lot',
        type: 'vehicle_lot',
      },
    });

    const response = await sendWhileIssueHoldsSite(
      { prisma: basePrisma, tenantPrisma: prisma, tenantId, siteId },
      () =>
        patch(vehicleId, {
          location_id: lot.id,
          expectedLocationId: from,
          reserved_for_customer_id: buyerId,
          reservation_deposit: 300,
          reservation_deposit_method: 'BANK_TRANSFER',
        }),
    );

    expect(response.status).toBe(200);
    expect(
      await prisma.vehicle.findFirstOrThrow({ where: { id: vehicleId } }),
    ).toMatchObject({ location_id: lot.id, reserved_for_customer_id: buyerId });
    expect(
      await prisma.vehicleDeposit.count({ where: { vehicle_id: vehicleId } }),
    ).toBe(1);
  }, 30_000);

  /** Writes over the current reservation as the dialog does: against what it has just read. */
  async function patchAsSeen(vehicleId: string, body: Record<string, unknown>) {
    const seen = await http()
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .expect(200);
    return patch(vehicleId, {
      expected_reserved_for_customer_id: seen.body.reserved_for_customer_id,
      expected_reserved_at: seen.body.reserved_at,
      ...body,
    });
  }

  const release = (vehicleId: string, extra: Record<string, unknown>) =>
    patchAsSeen(vehicleId, { reserved_for_customer_id: null, ...extra });

  async function sell(
    vehicleId: string,
    salePrice = 7000,
    tradeIn?: { allowance: number; vin: string },
  ) {
    const draft = await http()
      .post('/api/vehicle-sales')
      .set('Authorization', owner)
      .send({
        vehicle_id: vehicleId,
        customer_id: buyerId,
        sale_price: salePrice,
      })
      .expect(201);
    if (tradeIn) {
      await http()
        .put(`/api/vehicle-sales/${draft.body.id}/trade-in`)
        .set('Authorization', owner)
        .send({
          make: 'Skoda',
          model: 'Octavia',
          year: 2016,
          mileage: 98000,
          first_registration_date: addDays(viennaToday(), -3650),
          ...tradeIn,
        })
        .expect(200);
    }
    return http()
      .post(`/api/vehicle-sales/${draft.body.id}/finalize`)
      .set('Authorization', owner);
  }

  const openItem = async (invoiceId: string) => {
    const res = await http()
      .get('/api/finance/receivables')
      .query({ limit: 100 })
      .set('Authorization', accounting)
      .expect(200);
    return (res.body.data as { id: string; outstanding: string }[]).find(
      (item) => item.id === invoiceId,
    );
  };

  const deposits = async () =>
    (
      await http()
        .get('/api/finance/receivables/deposits')
        .set('Authorization', accounting)
        .expect(200)
    ).body.items as {
      vehicleId: string;
      amount: string;
      method: string;
      status: string;
      receivedByName: string | null;
      receivedOn: string;
    }[];

  const transfer = (invoiceId: string, amount: string) =>
    http()
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', owner)
      .send({
        amount,
        bookingDate: viennaToday(),
        reference: 'Rest',
        idempotencyKey: randomUUID(),
      });

  it('AUT-4444: reserve with deposit and sell leaves the price minus deposit open everywhere', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId);

    const held = (await deposits()).find((d) => d.vehicleId === vehicleId);
    expect(held).toMatchObject({
      amount: '300.00',
      method: 'BANK_TRANSFER',
      status: 'HELD',
      receivedOn: viennaToday(),
      receivedByName: expect.any(String),
    });

    const finalized = (await sell(vehicleId)).body;
    const invoiceId = finalized.invoice.id as string;
    expect(Number(finalized.invoice.total_gross)).toBe(7000);
    expect(finalized.invoice.status).toBe('FINALIZED');

    const settlement = await http()
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', owner)
      .expect(200);
    expect(settlement.body.outstanding).toBe('6700.00');
    expect(settlement.body.bankPayments).toEqual([
      expect.objectContaining({
        amount: '300.00',
        method: 'BANK_TRANSFER',
        deposit: true,
        bookingDate: viennaToday(),
      }),
    ]);

    expect((await openItem(invoiceId))?.outstanding).toBe('6700.00');
    expect((await deposits()).some((d) => d.vehicleId === vehicleId)).toBe(
      false,
    );

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.snapshot).toMatchObject({
      total_gross: '7000.00',
      deposit_paid: { amount: '300.00', received_on: viennaToday() },
    });

    // Dunning asks for the rest only.
    await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        due_date: new Date(`${addDays(viennaToday(), -30)}T12:00:00.000Z`),
        date_day: new Date(`${addDays(viennaToday(), -44)}T00:00:00.000Z`),
      },
    });
    const proposal = await http()
      .get('/api/finance/dunning/proposal')
      .query({ legalEntityId: invoice.legal_entity_id })
      .set('Authorization', owner)
      .expect(200);
    expect(
      (
        proposal.body.notices as {
          positions: { invoiceId: string; outstanding: string }[];
        }[]
      )
        .flatMap((notice) => notice.positions)
        .find((position) => position.invoiceId === invoiceId)?.outstanding,
    ).toBe('6700.00');

    // The deposit is not counted twice: the full price can no longer be booked.
    await transfer(invoiceId, '7000.00').expect(409);
    await transfer(invoiceId, '6700.00').expect(201);
    const paid = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(paid.status).toBe('PAID');
  });

  async function dunningOutstanding(invoiceId: string) {
    const invoice = await prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        due_date: new Date(`${addDays(viennaToday(), -30)}T12:00:00.000Z`),
        date_day: new Date(`${addDays(viennaToday(), -44)}T00:00:00.000Z`),
      },
    });
    const proposal = await http()
      .get('/api/finance/dunning/proposal')
      .query({ legalEntityId: invoice.legal_entity_id })
      .set('Authorization', owner)
      .expect(200);
    return (
      proposal.body.notices as {
        positions: { invoiceId: string; outstanding: string }[];
      }[]
    )
      .flatMap((notice) => notice.positions)
      .find((position) => position.invoiceId === invoiceId)?.outstanding;
  }

  it.each([
    ['leaves the rest open', 4000, '2700.00', 'FINALIZED'],
    ['covers the price together', 6700, undefined, 'PAID'],
  ])(
    'AUT-4444: trade-in and deposit: %s',
    async (_label, allowance, open, status) => {
      const vehicleId = await stockVehicle();
      await reserve(vehicleId);

      const finalized = await sell(vehicleId, 7000, {
        allowance,
        vin: `TRDDEPSAT0000${allowance}`,
      });
      expect(finalized.status).toBe(201);
      const invoiceId = finalized.body.invoice.id as string;

      expect(finalized.body.invoice.status).toBe(status);
      const settlement = await http()
        .get(`/api/invoices/${invoiceId}/settlement`)
        .set('Authorization', owner)
        .expect(200);
      expect(settlement.body.outstanding).toBe(open ?? '0.00');
      expect((await openItem(invoiceId))?.outstanding).toBe(open);
      expect(await dunningOutstanding(invoiceId)).toBe(open);
    },
  );

  it('AUT-4444: a deposit of unknown type is completed in a closed month and sold', async () => {
    const vehicleId = await stockVehicle();
    const receivedOn = addDays(viennaToday(), -10);
    await reserve(vehicleId, { reservation_deposit_received_on: receivedOn });
    await prisma.vehicleDeposit.updateMany({
      where: { vehicle_id: vehicleId },
      data: { method: null },
    });
    const lock = (lockDate: Date | null) =>
      seedTenantLockDate(prisma, tenantId, lockDate);
    await lock(new Date(`${addDays(viennaToday(), -5)}T23:59:59.999Z`));
    const entered = {
      reserved_for_customer_id: buyerId,
      reservation_deposit: 300,
      reservation_deposit_method: 'BANK_TRANSFER',
    };

    try {
      // The month is closed: moving money is refused, adding the missing type is not.
      const changed = await patchAsSeen(vehicleId, {
        ...entered,
        reservation_deposit: 400,
      });
      expect(changed.status).toBe(422);
      expect(changed.body.code).toBe('FISCAL_PERIOD_LOCKED');
      const completed = await patchAsSeen(vehicleId, entered);
      expect(completed.status).toBe(200);
      const finalized = await sell(vehicleId);
      expect(finalized.status).toBe(201);
      const invoiceId = finalized.body.invoice.id as string;
      expect((await openItem(invoiceId))?.outstanding).toBe('6700.00');
    } finally {
      await lock(null);
    }
  });

  it('AUT-4444: a kept credit blocks erasure until it is paid back', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId);
    const lifted = await release(vehicleId, {
      reservation_deposit_resolution: 'CUSTOMER_CREDIT',
    });
    expect(lifted.status).toBe(200);
    const kept = await prisma.vehicleDeposit.findFirstOrThrow({
      where: { vehicle_id: vehicleId },
    });
    const blockerIds = async () => {
      const res = await http()
        .get(`/api/customers/${buyerId}/erasure-status`)
        .set('Authorization', owner)
        .expect(200);
      return (res.body.blockers.items as { id: string }[]).map(
        (item) => item.id,
      );
    };
    const payBack = (bearer: string, body: object = { method: 'CASH' }) =>
      http()
        .post(`/api/finance/receivables/deposits/${kept.id}/pay-back`)
        .set('Authorization', bearer)
        .send(body);
    expect(await blockerIds()).toContain(kept.id);

    await payBack(sales).expect(403);
    // AUT-4688: how the money goes back is required and stored.
    await payBack(accounting, {}).expect(400);
    await payBack(accounting, { method: 'CARD' }).expect(400);
    await payBack(accounting).expect(204);
    expect(
      await prisma.vehicleDeposit.findFirstOrThrow({ where: { id: kept.id } }),
    ).toMatchObject({ status: 'PAID_BACK', paid_back_method: 'CASH' });
    await payBack(accounting).expect(409);

    expect(await blockerIds()).not.toContain(kept.id);
    expect((await deposits()).some((d) => d.vehicleId === vehicleId)).toBe(
      false,
    );
    const audits = await prisma.auditLog.findMany({
      where: { entity_type: 'VehicleDeposit', entity_id: kept.id },
    });
    expect(JSON.stringify(audits)).toContain('PAID_BACK');
  });

  it('AUT-4444: a cash deposit with its receipt marks a covered invoice as paid', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId, {
      reservation_deposit: 7000,
      reservation_deposit_method: 'CASH',
      reservation_deposit_receipt_number: 'BON-1',
    });

    const finalized = await sell(vehicleId);
    expect(finalized.status).toBe(201);

    expect(finalized.body.invoice.status).toBe('PAID');
    const payment = await prisma.payment.findFirstOrThrow({
      where: { invoice_id: finalized.body.invoice.id },
    });
    expect(payment).toMatchObject({
      method: 'CASH',
      status: 'SETTLED_EXTERNAL',
      external_receipt_number: 'BON-1',
    });
  });

  /** Runs with the site's company in the given fiscal mode, then restores it. */
  async function inFiscalMode(
    mode: 'REQUIRED_ACP_TSE' | 'REQUIRED_EXTERNAL_KASSE',
    run: () => Promise<void>,
  ) {
    const site = await prisma.site.findFirstOrThrow({
      where: { id: await resolveTestMainSiteId(basePrisma, tenantId) },
      include: { legal_entity: true },
    });
    const setMode = (rksv_mode: typeof site.legal_entity.rksv_mode) =>
      prisma.legalEntity.update({
        where: { id: site.legal_entity_id },
        data: { rksv_mode },
      });
    await setMode(mode);
    try {
      await run();
    } finally {
      await setMode(site.legal_entity.rksv_mode);
    }
  }

  it('AUT-4688: an ACP register site refuses cash and card and takes a bank transfer up to the invoice', async () => {
    const vehicleId = await stockVehicle();

    await inFiscalMode('REQUIRED_ACP_TSE', async () => {
      for (const method of ['CASH', 'CARD']) {
        const refused = await patch(vehicleId, {
          reserved_for_customer_id: buyerId,
          reservation_deposit: 2000,
          reservation_deposit_method: method,
          reservation_deposit_receipt_number: 'BON-2',
        }).expect(422);
        expect(refused.body.code).toBe(
          'RESERVATION_DEPOSIT_REGISTER_UNSUPPORTED',
        );
      }
      const vehicle = await prisma.vehicle.findFirstOrThrow({
        where: { id: vehicleId },
      });
      expect(vehicle.reserved_for_customer_id).toBeNull();

      const reserved = await reserve(vehicleId);
      expect(reserved.body.reservation_deposit_acp_register).toBe(true);
    });

    const finalized = await sell(vehicleId);
    expect(finalized.status).toBe(201);
    expect(
      (await openItem(finalized.body.invoice.id as string))?.outstanding,
    ).toBe('6700.00');
  });

  it('AUT-4688: a stored cash deposit stays and is marked as outside the register', async () => {
    const vehicleId = await stockVehicle();
    await inFiscalMode('REQUIRED_EXTERNAL_KASSE', async () => {
      const noReceipt = await patch(vehicleId, {
        reserved_for_customer_id: buyerId,
        reservation_deposit: 300,
        reservation_deposit_method: 'CASH',
      }).expect(422);
      expect(noReceipt.body.code).toBe('RESERVATION_DEPOSIT_RECEIPT_REQUIRED');
      await reserve(vehicleId, {
        reservation_deposit_method: 'CASH',
        reservation_deposit_receipt_number: 'BON-3',
      });
    });

    await inFiscalMode('REQUIRED_ACP_TSE', async () => {
      const resaved = await patchAsSeen(vehicleId, {
        reserved_for_customer_id: buyerId,
        reservation_deposit: 300,
        reservation_note: 'still reserved',
      });
      expect(resaved.status).toBe(200);
      expect(
        (await deposits()).find((d) => d.vehicleId === vehicleId),
      ).toMatchObject({ method: 'CASH', outsideRegister: true });
    });
  });

  it('AUT-4444: a deposit needs a payment type, and not from the future', async () => {
    const vehicleId = await stockVehicle();

    const noType = await patch(vehicleId, {
      reserved_for_customer_id: buyerId,
      reservation_deposit: 300,
    }).expect(422);
    expect(noType.body.code).toBe('RESERVATION_DEPOSIT_METHOD_REQUIRED');

    const future = await patch(vehicleId, {
      reserved_for_customer_id: buyerId,
      reservation_deposit: 300,
      reservation_deposit_method: 'CARD',
      reservation_deposit_received_on: addDays(viennaToday(), 2),
    }).expect(422);
    expect(future.body.code).toBe('RESERVATION_DEPOSIT_DATE_IN_FUTURE');
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    expect(vehicle.reserved_for_customer_id).toBeNull();
  });

  it('AUT-4444: a deposit of unknown type stops the sale until it is entered', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId);
    await prisma.vehicleDeposit.updateMany({
      where: { vehicle_id: vehicleId },
      data: { method: null },
    });

    const refused = await sell(vehicleId);
    expect(refused.status).toBe(422);

    expect(refused.body.code).toBe('RESERVATION_DEPOSIT_METHOD_REQUIRED');
  });

  it('AUT-4444: lifting a reservation asks what happens with the money and records it', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId);

    const refused = await release(vehicleId, {});
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('RESERVATION_DEPOSIT_RESOLUTION_REQUIRED');

    const noWay = await release(vehicleId, {
      reservation_deposit_resolution: 'PAID_BACK',
    });
    expect(noWay.status).toBe(422);
    expect(noWay.body.code).toBe('RESERVATION_DEPOSIT_PAYBACK_METHOD_REQUIRED');

    const lifted = await release(vehicleId, {
      reservation_deposit_resolution: 'PAID_BACK',
      reservation_deposit_payback_method: 'BANK_TRANSFER',
    });
    expect(lifted.status).toBe(200);
    const paidBack = await prisma.vehicleDeposit.findFirstOrThrow({
      where: { vehicle_id: vehicleId },
    });
    expect(paidBack).toMatchObject({
      status: 'PAID_BACK',
      paid_back_method: 'BANK_TRANSFER',
    });
    expect(paidBack.resolved_at).not.toBeNull();
    expect(paidBack.resolved_by_user_id).not.toBeNull();
    expect((await deposits()).some((d) => d.vehicleId === vehicleId)).toBe(
      false,
    );
    const detail = await http()
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .expect(200);
    expect(detail.body.reservation_history[0]).toMatchObject({
      event: 'RESERVATION_RELEASED',
      deposit_resolution: 'PAID_BACK',
    });
  });

  it('AUT-4444: a deposit kept as customer credit stays visible to accounting', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId);

    const lifted = await release(vehicleId, {
      reservation_deposit_resolution: 'CUSTOMER_CREDIT',
    });
    expect(lifted.status).toBe(200);

    expect(
      (await deposits()).find((d) => d.vehicleId === vehicleId),
    ).toMatchObject({ amount: '300.00', status: 'CUSTOMER_CREDIT' });
  });

  it('AUT-4444: only accounting and admins read the deposits', async () => {
    await http()
      .get('/api/finance/receivables/deposits')
      .set('Authorization', sales)
      .expect(403);
    expect(Array.isArray(await deposits())).toBe(true);
  });
});
