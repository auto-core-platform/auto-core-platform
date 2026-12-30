import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  addDays,
  viennaToday,
} from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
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

/** AUT-4600: a bank or a leasing company pays or buys the vehicle. */
describe('Vehicle sale financing (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let owner: string;
  let accounting: string;
  let sales: string;
  let vendorId: string;
  let driverId: string;
  let companyId: string;
  let vinCounter = 0;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    installFakeInvoiceArchiveStorage(app);
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'vehicle-financing');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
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
    await request(app.getHttpServer())
      .patch('/api/me/active-site')
      .set('Authorization', sales)
      .send({ siteId })
      .expect(200);

    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Demo Vehicle Vendor',
          email: 'vendor-financing@test.invalid',
          account_number: 'VC-FINANCING',
        },
      })
    ).id;
    const address = {
      address_street: 'Musterweg 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    };
    driverId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Demo',
          last_name: 'Driver',
          type: 'PRIVATE',
          ...address,
        },
      })
    ).id;
    companyId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Demo',
          last_name: 'Leasing',
          company_name: 'Demo Leasing GmbH',
          type: 'COMPANY',
          vat_id: 'ATU12345678',
          ...address,
        },
      })
    ).id;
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
        vin: `WVWFNSAT${String(vinCounter).padStart(9, '0')}`,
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

  async function draftSale(vehicleId: string, price = 25000): Promise<string> {
    const draft = await http()
      .post('/api/vehicle-sales')
      .set('Authorization', owner)
      .send({
        vehicle_id: vehicleId,
        customer_id: driverId,
        sale_price: price,
      })
      .expect(201);
    return draft.body.id as string;
  }

  const putFinancing = (
    saleId: string,
    body: Record<string, unknown>,
    auth = sales,
  ) =>
    http()
      .put(`/api/vehicle-sales/${saleId}/financing`)
      .set('Authorization', auth)
      .send(body);

  const removeFinancing = (saleId: string, auth = sales) =>
    http()
      .delete(`/api/vehicle-sales/${saleId}/financing`)
      .set('Authorization', auth);

  const getSale = async (saleId: string) =>
    (
      await http()
        .get(`/api/vehicle-sales/${saleId}`)
        .set('Authorization', owner)
        .expect(200)
    ).body;

  const finalize = async (saleId: string): Promise<string> => {
    const res = await http()
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', owner)
      .expect(201);
    return res.body.invoice.id as string;
  };

  const loan = (extra: Record<string, unknown> = {}) => ({
    kind: 'LOAN',
    state: 'APPROVED',
    bank_name: 'Demo Autobank',
    financed_amount: 20000,
    contract_number: 'KR-4711',
    ...extra,
  });

  const transfer = (invoiceId: string, amount: string, fromFinancer = false) =>
    http()
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', owner)
      .send({
        amount,
        bookingDate: viennaToday(),
        reference: 'Transfer',
        idempotencyKey: randomUUID(),
        ...(fromFinancer ? { fromFinancer: true } : {}),
      });

  /** The amount the dunning proposal asks for, with the invoice made 30 days overdue. */
  async function dunned(invoiceId: string): Promise<string | undefined> {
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

  it('leaves a normal sale without any financing and dunned in full', async () => {
    const saleId = await draftSale(await stockVehicle(), 7000);
    expect((await getSale(saleId)).financing).toBeNull();

    const invoiceId = await finalize(saleId);

    expect((await getSale(saleId)).financing).toBeNull();
    expect(await dunned(invoiceId)).toBe('7000.00');
  });

  it('leasing: bills the company and gives the car the driver and the company', async () => {
    const vehicleId = await stockVehicle();
    const saleId = await draftSale(vehicleId);
    const contractEndsOn = addDays(viennaToday(), 1095);

    const saved = await putFinancing(saleId, {
      kind: 'LEASING',
      state: 'APPROVED',
      leasing_company_id: companyId,
      contract_number: 'LV-100',
      contract_ends_on: contractEndsOn,
    }).expect(200);
    expect(saved.body.customer_id).toBe(companyId);
    expect(saved.body.financing).toMatchObject({
      kind: 'LEASING',
      driver_customer_id: driverId,
      bank_open: '0.00',
    });

    const invoiceId = await finalize(saleId);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.snapshot).toMatchObject({
      customer: expect.objectContaining({
        company_name: 'Demo Leasing GmbH',
      }),
    });
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    // Reminders and appointments go to the vehicle's main contact.
    expect(vehicle.customer_id).toBe(driverId);
    const parties = await prisma.vehicleParty.findMany({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, valid_to: null },
    });
    expect(parties).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'OWNER', customer_id: driverId }),
        expect.objectContaining({ role: 'DRIVER', customer_id: driverId }),
      ]),
    );
    const leasing = await prisma.vehicleParty.findFirstOrThrow({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, role: 'LEASING' },
    });
    expect(leasing).toMatchObject({
      customer_id: companyId,
      notes: 'LV-100',
    });
    expect(leasing.valid_to?.toISOString().slice(0, 10)).toBe(contractEndsOn);

    // The invoice stands: another recipient is refused.
    const refused = await removeFinancing(saleId).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_FINANCING_INVOICE_ISSUED');
  });

  const leasing = (extra: Record<string, unknown> = {}) => ({
    kind: 'LEASING',
    state: 'APPROVED',
    leasing_company_id: companyId,
    contract_number: 'LV-200',
    ...extra,
  });

  it('leasing: takes state, contract number and end after the invoice', async () => {
    const vehicleId = await stockVehicle();
    const saleId = await draftSale(vehicleId);
    await putFinancing(saleId, leasing()).expect(200);
    await finalize(saleId);
    const contractEndsOn = addDays(viennaToday(), 730);

    const saved = await putFinancing(saleId, {
      kind: 'LEASING',
      state: 'PAID_OUT',
      contract_number: 'LV-201',
      contract_ends_on: contractEndsOn,
    }).expect(200);

    expect(saved.body.financing).toMatchObject({ state: 'PAID_OUT' });
    const party = await prisma.vehicleParty.findFirstOrThrow({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, role: 'LEASING' },
    });
    expect(party).toMatchObject({ customer_id: companyId, notes: 'LV-201' });
    expect(party.valid_to?.toISOString().slice(0, 10)).toBe(contractEndsOn);
  });

  it('leasing: credits the deposit of the driver and keeps it on the sale', async () => {
    const vehicleId = await stockVehicle();
    await http()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .send({
        reserved_for_customer_id: driverId,
        reservation_deposit: 300,
        reservation_deposit_method: 'BANK_TRANSFER',
      })
      .expect(200);
    const saleId = await draftSale(vehicleId);
    await putFinancing(saleId, leasing()).expect(200);

    const invoiceId = await finalize(saleId);

    expect(Number((await getSale(saleId)).reservation_deposit)).toBe(300);
    const settlement = await http()
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', owner)
      .expect(200);
    expect(settlement.body.outstanding).toBe('24700.00');
  });

  it('leasing draft: the buyer cannot be set to the driver, and removing it bills the driver', async () => {
    const saleId = await draftSale(await stockVehicle());
    await putFinancing(saleId, leasing()).expect(200);

    const refused = await http()
      .patch(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', owner)
      .send({ customer_id: driverId })
      .expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_FINANCING_DRIVER_REQUIRED');

    const removed = await removeFinancing(saleId).expect(200);
    expect(removed.body).toMatchObject({
      customer_id: driverId,
      financing: null,
    });
  });

  it('leasing needs a company that is not the driver', async () => {
    const saleId = await draftSale(await stockVehicle());

    const res = await putFinancing(saleId, {
      kind: 'LEASING',
      state: 'REQUESTED',
    }).expect(422);

    expect(res.body.code).toBe('VEHICLE_SALE_FINANCING_DRIVER_REQUIRED');
  });

  it('loan: two open amounts, each payable on its own, and the bank part is not dunned', async () => {
    const saleId = await draftSale(await stockVehicle());
    await putFinancing(saleId, loan()).expect(200);
    const invoiceId = await finalize(saleId);

    expect((await getSale(saleId)).financing).toMatchObject({
      customer_open: '5000.00',
      bank_open: '20000.00',
    });
    expect(await dunned(invoiceId)).toBe('5000.00');

    await transfer(invoiceId, '20000.00', true).expect(201);
    expect((await getSale(saleId)).financing).toMatchObject({
      customer_open: '5000.00',
      bank_open: '0.00',
    });

    await transfer(invoiceId, '5000.00').expect(201);
    const paid = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(paid.status).toBe('PAID');
  });

  it('loan: the customer can pay first and the bank part stays open', async () => {
    const saleId = await draftSale(await stockVehicle());
    await putFinancing(saleId, loan()).expect(200);
    const invoiceId = await finalize(saleId);

    await transfer(invoiceId, '5000.00').expect(201);

    expect((await getSale(saleId)).financing).toMatchObject({
      customer_open: '0.00',
      bank_open: '20000.00',
    });
    expect(await dunned(invoiceId)).toBeUndefined();
  });

  it('refused after the invoice: another bank or the customer pays, without typing the sale again', async () => {
    const saleId = await draftSale(await stockVehicle());
    await putFinancing(saleId, loan({ state: 'REQUESTED' })).expect(200);
    const invoiceId = await finalize(saleId);

    await putFinancing(saleId, loan({ state: 'REFUSED' })).expect(200);
    expect((await getSale(saleId)).financing).toMatchObject({
      state: 'REFUSED',
      customer_open: '25000.00',
      bank_open: '0.00',
    });
    expect(await dunned(invoiceId)).toBe('25000.00');

    await putFinancing(saleId, loan({ bank_name: 'Zweite Bank' })).expect(200);
    expect(await dunned(invoiceId)).toBe('5000.00');

    const paysSelf = await removeFinancing(saleId).expect(200);
    expect(paysSelf.body).toMatchObject({
      financing: null,
      status: 'INVOICED',
    });
    expect(await dunned(invoiceId)).toBe('25000.00');
  });

  it('takes trade-in and deposit off the part of the customer, not of the bank', async () => {
    const vehicleId = await stockVehicle();
    await http()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .send({
        reserved_for_customer_id: driverId,
        reservation_deposit: 300,
        reservation_deposit_method: 'BANK_TRANSFER',
      })
      .expect(200);
    const saleId = await draftSale(vehicleId);
    await http()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', owner)
      .send({
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        first_registration_date: addDays(viennaToday(), -3650),
        vin: 'TMBFNTRADE0000001',
        allowance: 2000,
      })
      .expect(200);
    await putFinancing(saleId, loan()).expect(200);
    await finalize(saleId);

    expect((await getSale(saleId)).financing).toMatchObject({
      customer_open: '2700.00',
      bank_open: '20000.00',
    });
  });

  const putLoan = (purchaseId: string, amount?: number) =>
    http()
      .put(`/api/vehicle-purchases/${purchaseId}/loan`)
      .set('Authorization', owner)
      .send({ bank: 'Demo Autobank', contract_number: 'KR-1', amount })
      .expect(200);

  async function saleWithTradeIn(vin: string) {
    const saleId = await draftSale(await stockVehicle(), 30000);
    const tradeIn = await http()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', owner)
      .send({
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        first_registration_date: addDays(viennaToday(), -3650),
        vin,
        allowance: 10000,
      })
      .expect(200);
    await putFinancing(saleId, loan()).expect(200);
    return {
      saleId,
      purchaseId: tradeIn.body.trade_in_purchase.id as string,
    };
  }

  async function saleWithTradeInLoan(vin: string, amount?: number) {
    const { saleId, purchaseId } = await saleWithTradeIn(vin);
    await putLoan(purchaseId, amount);
    return saleId;
  }

  it('AUT-4791: keeps the loan of the trade-in car in the rest before and after the invoice', async () => {
    const saleId = await saleWithTradeInLoan('TMBFNTRADE0000002', 6000);
    const expected = {
      amount_due_preview: '26000',
      financing: { customer_open: '6000.00', bank_open: '20000.00' },
    };

    expect(await getSale(saleId)).toMatchObject(expected);
    await finalize(saleId);
    expect(await getSale(saleId)).toMatchObject(expected);
  });

  it('AUT-4791: names no rest while the loan amount of the trade-in is unknown', async () => {
    const saleId = await saleWithTradeInLoan('TMBFNTRADE0000003');

    expect(await getSale(saleId)).toMatchObject({
      amount_due_preview: null,
      financing: { customer_open: null, bank_open: null },
    });
  });

  it('AUT-4791: keeps only the bank part when a loan without amount is recorded after the invoice', async () => {
    const { saleId, purchaseId } = await saleWithTradeIn('TMBFNTRADE0000004');
    await finalize(saleId);

    await putLoan(purchaseId);

    expect(await getSale(saleId)).toMatchObject({
      amount_due_preview: null,
      financing: { customer_open: null, bank_open: '20000.00' },
    });
  });

  it('says when the approval ends before the planned handover', async () => {
    const saleId = await draftSale(await stockVehicle());
    const validUntil = addDays(viennaToday(), 10);

    const early = await putFinancing(
      saleId,
      loan({
        approval_valid_until: validUntil,
        planned_handover_on: addDays(validUntil, 5),
      }),
    ).expect(200);
    expect(early.body.financing.approval_expires_before_handover).toBe(true);

    const inTime = await putFinancing(
      saleId,
      loan({
        approval_valid_until: validUntil,
        planned_handover_on: validUntil,
      }),
    ).expect(200);
    expect(inTime.body.financing.approval_expires_before_handover).toBe(false);
  });

  it('rejects a loan without a bank or above the price', async () => {
    const saleId = await draftSale(await stockVehicle(), 7000);

    const noBank = await putFinancing(saleId, loan({ bank_name: ' ' })).expect(
      422,
    );
    expect(noBank.body.code).toBe('VEHICLE_SALE_FINANCING_BANK_REQUIRED');
    const tooHigh = await putFinancing(saleId, loan()).expect(422);
    expect(tooHigh.body.code).toBe('VEHICLE_SALE_FINANCING_AMOUNT_TOO_HIGH');
    expect((await getSale(saleId)).financing).toBeNull();
  });

  it('is changed by the sales role only, not by accounting', async () => {
    const saleId = await draftSale(await stockVehicle());

    await putFinancing(saleId, loan(), accounting).expect(403);
    await removeFinancing(saleId, accounting).expect(403);
  });
});
