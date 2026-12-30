import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { loadAccountingExportCandidates } from '../src/finance/accounting-export/accounting-export-candidates.js';
import { allocationRulesForProfile } from '../src/finance/accounting-export/accounting-export-allocation-rules.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { sendWhileDunningHoldsSettings } from './helpers/invoice-lock-order.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-3338: down payment invoices and their deduction on the final invoice. */
describe('Down payments (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let owner: string;
  let tech: string;
  let sales: string;
  let customerId: string;
  let vendorId: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    installFakeInvoiceArchiveStorage(app);
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut3338');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
    await createMemberBearer(basePrisma, auth, tenant, 'TECH');
    const member = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: `e2e-tech-${tenantId}` },
    });
    tech = `Bearer ${createTestAuthToken(auth, tenant, {
      sub: member.firebaseUid!,
      email: member.email,
      role: 'TECH',
    })}`;
    sales = await createMemberBearer(basePrisma, auth, tenant, 'SALES');
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      includeVehicleMargin: true,
    });
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const seller = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: seller.id,
        site_id: (await prisma.site.findFirstOrThrow()).id,
        is_active: true,
      },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Demo Vehicle Vendor',
          email: 'vendor-aut3338@test.invalid',
          account_number: 'VC-3338',
        },
      })
    ).id;
  });

  /** The fake archive leaves brand rows that the tenant cleanup does not reach. */
  async function deleteBrandRows() {
    await basePrisma.$executeRawUnsafe(
      'DELETE FROM "invoice_brand_asset_references" WHERE "tenant_id" = $1',
      tenantId,
    );
    await prisma.documentBrandProfile.deleteMany();
    await prisma.documentBrandAsset.deleteMany();
  }

  afterAll(async () => {
    if (tenantId) {
      await deleteBrandRows();
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const api = () => request(app.getHttpServer());
  const post = (path: string, body?: object, bearer = owner) =>
    api().post(`/api${path}`).set('Authorization', bearer).send(body);

  const invoiceRow = (id: string) =>
    prisma.invoice.findFirstOrThrow({
      where: { id },
      include: { items: { orderBy: { position: 'asc' } } },
    });

  const pay = (invoiceId: string, amount: string) =>
    post(`/invoices/${invoiceId}/transfer-payments`, {
      amount,
      bookingDate: viennaToday(),
      reference: 'Anzahlung',
      idempotencyKey: randomUUID(),
    }).expect(201);

  async function engineOrder() {
    const order = await post('/sales-orders', {
      customer_id: customerId,
      items: [
        {
          description: 'Engine',
          quantity: 1,
          unit_price: 3333.33,
          tax_rate: 20,
        },
      ],
    }).expect(201);
    return order.body.id as string;
  }

  async function exportRows() {
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { legal_entity_id: { not: null } },
    });
    const today = new Date(`${viennaToday()}T00:00:00.000Z`);
    const candidates = await loadAccountingExportCandidates(
      prisma,
      tenantId,
      invoice.legal_entity_id!,
      today,
      today,
      allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
        rzl: { steuercodes: { vat20: '20' } },
      }),
    );
    return new Map(candidates.map((candidate) => [candidate.id, candidate]));
  }

  /** Outstanding amount by invoice number, as the open item list shows it. */
  async function openItems(): Promise<Record<string, string>> {
    const list = await api()
      .get('/api/finance/receivables')
      .query({ customerId, limit: 100 })
      .set('Authorization', owner)
      .expect(200);
    return Object.fromEntries(
      (list.body.data as { invoiceNumber: string; outstanding: string }[]).map(
        (row) => [row.invoiceNumber, row.outstanding],
      ),
    );
  }

  // A deducted down payment books as a positive row on the other side.
  const taxOf = (rows: { tax: string; polarity: string }[] = []) =>
    rows
      .reduce(
        (sum, row) => sum + Number(row.tax) * (row.polarity === 'S' ? 1 : -1),
        0,
      )
      .toFixed(2);

  /** A sales order with a paid down payment of 1,500. */
  async function paidDownPayment() {
    const orderId = await engineOrder();
    const asked = await post('/down-payments', {
      salesOrderId: orderId,
      amount: 1500,
    }).expect(201);
    await pay(asked.body.invoiceId, '1500.00');
    return { orderId, invoiceId: asked.body.invoiceId as string };
  }

  async function finalSaleInvoice(saleId: string) {
    const finalized = await post(`/vehicle-sales/${saleId}/finalize`).expect(
      201,
    );
    return invoiceRow(finalized.body.invoice.id);
  }

  it('1,500 of 4,000: down payment invoice, payment, final invoice with 2,083.33 + 416.67 left', async () => {
    const orderId = await engineOrder();
    const asked = await post('/down-payments', {
      salesOrderId: orderId,
      amount: 1500,
    }).expect(201);
    expect(asked.body).toMatchObject({
      net: '1250.00',
      tax: '250.00',
      gross: '1500.00',
      status: 'OPEN',
      number: expect.any(String),
    });

    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    const finalize = () =>
      api()
        .put(`/api/sales/invoices/${draft.body.id}/finalize`)
        .set('Authorization', owner);
    const refused = await finalize().expect(409);
    expect(refused.body.code).toBe('DOWN_PAYMENT_UNPAID');
    // Unpaid: its VAT is not due yet, and it is an open item over 1,500.
    expect((await exportRows()).has(asked.body.invoiceId)).toBe(false);
    expect((await openItems())[asked.body.number]).toBe('1500.00');

    // Each part of the money is taxed with its receipt.
    await pay(asked.body.invoiceId, '500.00');
    expect(taxOf((await exportRows()).get(asked.body.invoiceId)?.rows)).toBe(
      '83.33',
    );
    await pay(asked.body.invoiceId, '1000.00');
    const paidRows = (await exportRows()).get(asked.body.invoiceId);
    expect(paidRows).toMatchObject({ date: viennaToday(), blockers: [] });
    expect(taxOf(paidRows?.rows)).toBe('250.00');

    // Open items: the down payment is gone once paid, and only the rest is open after the final invoice.
    expect((await openItems())[asked.body.number] ?? '0.00').toBe('0.00');
    await finalize().expect(200);
    const final = await invoiceRow(draft.body.id);
    expect((await openItems())[final.invoice_number!]).toBe('2500.00');
    // Its own number from the normal series: the next invoice follows without a gap.
    const serial = (number: string) => Number(number.match(/\d+$/)![0]);
    expect(serial(final.invoice_number!)).toBe(serial(asked.body.number) + 1);
    expect(final.total_net.toFixed(2)).toBe('2083.33');
    expect(final.total_tax.toFixed(2)).toBe('416.67');
    expect(final.total_gross.toFixed(2)).toBe('2500.00');
    expect(final.items.at(-1)?.description).toContain(asked.body.number);
    expect(final.items.at(-1)?.line_total?.toFixed(2)).toBe('-1250.00');
    expect(final.snapshot).toMatchObject({
      total_gross: '2500.00',
      down_payments: [
        { number: asked.body.number, net: '1250.00', tax: '250.00' },
      ],
    });
    const finalRows = (await exportRows()).get(final.id);
    expect(finalRows?.blockers).toEqual([]);
    expect(taxOf(finalRows?.rows)).toBe('416.67');

    const list = await api()
      .get('/api/down-payments')
      .query({ salesOrderId: orderId })
      .set('Authorization', owner)
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        status: 'DEDUCTED',
        deductedOnNumber: final.invoice_number,
      }),
    ]);
  });

  it('a lost order: the unpaid down payment is cancelled by credit note and no longer counts', async () => {
    const orderId = await engineOrder();
    const asked = await post('/down-payments', {
      salesOrderId: orderId,
      percent: 25,
    }).expect(201);
    expect(asked.body.gross).toBe('1000.00');

    const credit = await post(
      `/invoices/${asked.body.invoiceId}/credit-notes`,
      {
        date: viennaToday(),
        reason: 'Order cancelled',
        mode: 'FULL',
      },
    );
    expect(credit.body).toMatchObject({ status: 'DRAFT' });
    await post(`/credit-notes/${credit.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut3338-${credit.body.id}`,
    }).expect(201);

    const list = await api()
      .get('/api/down-payments')
      .query({ salesOrderId: orderId })
      .set('Authorization', owner)
      .expect(200);
    expect(list.body.items[0].status).toBe('CANCELLED');
    const rows = await exportRows();
    expect(rows.has(asked.body.invoiceId)).toBe(false);
    expect(rows.has(credit.body.id)).toBe(false);
  });

  it('a paid down payment is cancelled: the money goes back and the VAT is corrected', async () => {
    const { invoiceId } = await paidDownPayment();

    const credit = await post(`/invoices/${invoiceId}/credit-notes`, {
      date: viennaToday(),
      reason: 'Order cancelled',
      mode: 'FULL',
    }).expect(201);
    await post(`/credit-notes/${credit.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut3338-${credit.body.id}`,
    }).expect(201);
    await post(`/invoices/${invoiceId}/credit-payouts`, {
      idempotencyKey: randomUUID(),
      bookingDate: viennaToday(),
      amount: '1500.00',
      reference: 'Rueckzahlung',
      payoutWay: 'BANK_TRANSFER',
      reason: 'Wunsch des Kunden',
    }).expect(201);

    const correction = (await exportRows()).get(credit.body.id);
    expect(correction).toMatchObject({ date: viennaToday(), blockers: [] });
    expect(taxOf(correction?.rows)).toBe('-250.00');
  });

  it('cannot be cancelled while the final invoice deducts it', async () => {
    const { orderId, invoiceId } = await paidDownPayment();
    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    await api()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', owner)
      .expect(200);

    const refused = await post(`/invoices/${invoiceId}/credit-notes`, {
      date: viennaToday(),
      reason: 'Order cancelled',
      mode: 'FULL',
    }).expect(409);
    expect(refused.body.code).toBe('DOWN_PAYMENT_ALREADY_DEDUCTED');
  });

  it('a fully prepaid order can still be cancelled: final invoice first, then the down payment', async () => {
    const orderId = await engineOrder();
    const asked = await post('/down-payments', {
      salesOrderId: orderId,
      percent: 100,
    }).expect(201);
    const downPaymentId = asked.body.invoiceId as string;
    await pay(downPaymentId, asked.body.gross);
    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    await api()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', owner)
      .expect(200);
    expect(await invoiceRow(draft.body.id)).toMatchObject({ status: 'PAID' });

    for (const invoiceId of [draft.body.id as string, downPaymentId]) {
      const credit = await post(`/invoices/${invoiceId}/credit-notes`, {
        date: viennaToday(),
        reason: 'Order cancelled',
        mode: 'FULL',
      }).expect(201);
      await post(`/credit-notes/${credit.body.id}/finalize`, {
        expectedVersion: 1,
        idempotencyKey: `aut3338-${credit.body.id}`,
      }).expect(201);
    }
  });

  it('refuses more than the order is worth, an empty request and a tech', async () => {
    const orderId = await engineOrder();
    const tooMuch = await post('/down-payments', {
      salesOrderId: orderId,
      amount: 4000.01,
    }).expect(422);
    expect(tooMuch.body.code).toBe('DOWN_PAYMENT_EXCEEDS_TOTAL');
    const empty = await post('/down-payments', {
      salesOrderId: orderId,
    }).expect(422);
    expect(empty.body.code).toBe('DOWN_PAYMENT_AMOUNT_INVALID');
    await post(
      '/down-payments',
      { salesOrderId: orderId, amount: 100 },
      tech,
    ).expect(403);
    await api()
      .get('/api/down-payments')
      .query({ salesOrderId: orderId })
      .set('Authorization', tech)
      .expect(403);
  });

  async function stockVehicle(vin: string): Promise<string> {
    const created = await post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendorId,
      tax_basis: 'DEALER_MARGIN',
      vin,
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
      purchase_price: 3600,
    }).expect(201);
    const received = await post(
      `/vehicle-purchases/${created.body.id}/receive`,
    ).expect(201);
    return received.body.vehicle_id as string;
  }

  const draftSale = async (vehicleId: string) =>
    (
      await post('/vehicle-sales', {
        vehicle_id: vehicleId,
        customer_id: customerId,
        sale_price: 4800,
      }).expect(201)
    ).body.id as string;

  it('margin car: a receipt without VAT, and only the rest of the margin VAT on the final invoice', async () => {
    const saleId = await draftSale(await stockVehicle('WVWAUT33380000001'));
    const asked = await post('/down-payments', {
      vehicleSaleId: saleId,
      amount: 2400,
    }).expect(201);
    expect(asked.body).toMatchObject({ tax: '0.00', gross: '2400.00' });
    expect((await invoiceRow(asked.body.invoiceId)).snapshot).toMatchObject({
      tax_mode: 'MARGIN_SCHEME',
      down_payment: true,
      margin: { margin_tax: '100.00' },
    });
    await pay(asked.body.invoiceId, '2400.00');

    const final = await finalSaleInvoice(saleId);
    expect(final.total_gross.toFixed(2)).toBe('2400.00');
    // The row carries the margin VAT of the rest; the document shows none.
    expect(final.total_tax.toFixed(2)).toBe('100.00');
    expect(final.total_net.toFixed(2)).toBe('2300.00');
    expect(final.snapshot).toMatchObject({ margin: { margin_tax: '100.00' } });
  });

  it('a cancelled down payment must be restored before the final invoice can count again', async () => {
    const { orderId, invoiceId } = await paidDownPayment();
    const draft = await post(`/sales-orders/${orderId}/create-invoice`).expect(
      201,
    );
    await api()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', owner)
      .expect(200);
    const credit = async (id: string) => {
      const created = await post(`/invoices/${id}/credit-notes`, {
        date: viennaToday(),
        reason: 'Order cancelled',
        mode: 'FULL',
      }).expect(201);
      const finalized = await post(
        `/credit-notes/${created.body.id}/finalize`,
        { expectedVersion: 1, idempotencyKey: `aut3338-${created.body.id}` },
      ).expect(201);
      return finalized.body as { id: string; version: number };
    };
    const finalCredit = await credit(draft.body.id as string);
    const downPaymentCredit = await credit(invoiceId);
    const reverse = ({ id, version }: { id: string; version: number }) =>
      post(`/credit-notes/${id}/reversal`, { expectedVersion: version });

    const state = await api()
      .get(`/api/credit-notes/${finalCredit.id}/reversal`)
      .set('Authorization', owner)
      .expect(200);
    expect(state.body.blockedCode).toBe(
      'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_CANCELLED',
    );
    const refused = await reverse(finalCredit).expect(409);
    expect(refused.body.code).toBe(
      'CREDIT_NOTE_REVERSAL_DOWN_PAYMENT_CANCELLED',
    );

    // Nothing was paid back, so the restored down payment is paid again.
    await reverse(downPaymentCredit).expect(201);
    await reverse(finalCredit).expect(201);
  });

  it('a tax-free case and a down payment exclude each other until it is cancelled (AUT-4790)', async () => {
    const exportBuyer = await seedInvoiceReadyCustomer(basePrisma, tenantId);
    await prisma.customer.update({
      where: { id: exportBuyer.id },
      data: { address_country: 'CH' },
    });
    const vehicleId = await stockVehicle('WVWAUT47900000001');
    const saleId = (
      await post('/vehicle-sales', {
        vehicle_id: vehicleId,
        customer_id: exportBuyer.id,
        sale_price: 30000,
      }).expect(201)
    ).body.id as string;
    // A margin car has no tax-free case; waiving the margin scheme opens it.
    await api()
      .put(`/api/vehicle-sales/${saleId}/margin-waiver`)
      .set('Authorization', owner)
      .send({ waived: true })
      .expect(200);
    const setTaxCase = (taxCase: string) =>
      api()
        .put(`/api/vehicle-sales/${saleId}/tax-case`)
        .set('Authorization', owner)
        .send({ taxCase });
    const ask = () =>
      post('/down-payments', { vehicleSaleId: saleId, amount: 10000 });

    await setTaxCase('EXPORT').expect(200);
    const refusedAsk = await ask().expect(422);
    expect(refusedAsk.body.code).toBe('DOWN_PAYMENT_TAX_FREE_SALE');

    await setTaxCase('DOMESTIC').expect(200);
    const asked = await ask().expect(201);
    const refusedCase = await setTaxCase('EXPORT').expect(409);
    expect(refusedCase.body.code).toBe('DOWN_PAYMENT_BLOCKS_TAX_CASE');
    expect(
      (await prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } }))
        .tax_case,
    ).toBe('DOMESTIC');

    const credit = await post(`/invoices/${asked.body.invoiceId}/credit-notes`, {
      date: viennaToday(),
      reason: 'Export sale',
      mode: 'FULL',
    }).expect(201);
    await post(`/credit-notes/${credit.body.id}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut4790-${credit.body.id}`,
    }).expect(201);
    await setTaxCase('EXPORT').expect(200);
  });

  it('takes the reservation deposit over into a paid down payment invoice', async () => {
    const vehicleId = await stockVehicle('WVWAUT33380000002');
    await api()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .send({
        reserved_for_customer_id: customerId,
        reservation_deposit: 300,
        reservation_deposit_method: 'BANK_TRANSFER',
      })
      .expect(200);
    const saleId = await draftSale(vehicleId);

    const taken = await post('/down-payments', {
      vehicleSaleId: saleId,
    }).expect(201);
    expect(taken.body).toMatchObject({ gross: '300.00', status: 'PAID' });

    const final = await finalSaleInvoice(saleId);
    expect(final.total_gross.toFixed(2)).toBe('4500.00');
  });

  it('cancels a sale whose deposit was taken over with the down payment answer alone (AUT-4689)', async () => {
    const vehicleId = await stockVehicle('WVWAUT33380000003');
    await api()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner)
      .send({
        reserved_for_customer_id: customerId,
        reservation_deposit: 300,
        reservation_deposit_method: 'BANK_TRANSFER',
      })
      .expect(200);
    const saleId = await draftSale(vehicleId);
    const taken = await post('/down-payments', {
      vehicleSaleId: saleId,
    }).expect(201);
    const invoiceId = taken.body.invoiceId as string;
    const view = await api()
      .get(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', owner)
      .expect(200);
    expect(view.body.reservation_deposit_held).toBe(false);

    await post(`/vehicle-sales/${saleId}/cancel`, {
      reason: 'Customer withdrew',
      down_payment_resolution: 'PAY_BACK',
    }).expect(201);

    expect(
      await prisma.creditNote.count({
        where: { original_invoice_id: invoiceId },
      }),
    ).toBe(1);
    expect(
      await prisma.invoiceDownPayment.count({
        where: { invoice_id: invoiceId, payout_requested_at: { not: null } },
      }),
    ).toBe(1);
  });

  /** AUT-4724: a down payment over the whole order is the invoice total to the cent. */
  describe('rounding of the full down payment', () => {
    // The suite's profile books 20 % only; these orders carry 10 % lines too.
    beforeAll(async () => {
      const profile =
        await prisma.legalEntityAccountingProfile.findFirstOrThrow();
      const rules = profile.mapping_rules as { taxMode: string }[];
      await prisma.legalEntityAccountingProfile.update({
        where: { id: profile.id },
        data: {
          mapping_rules: [
            ...rules,
            ...rules
              .filter((rule) => rule.taxMode === 'STANDARD')
              .map((rule) => ({ ...rule, taxRate: '10.00' })),
          ],
        },
      });
    });

    // 0.03 and 0.05 net round up line by line (0.04 and 0.06), but not on the sum of the rate.
    const small = (unit_price: number, tax_rate: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        description: `Small ${tax_rate}-${index}`,
        quantity: 1,
        unit_price,
        tax_rate,
      }));

    const salesOrder = async (items: object[]) =>
      (
        await post('/sales-orders', { customer_id: customerId, items }).expect(
          201,
        )
      ).body.id as string;

    async function paidAsk(body: object) {
      const asked = await post('/down-payments', body).expect(201);
      await pay(asked.body.invoiceId, asked.body.gross);
      return asked.body as { gross: string; net: string; tax: string };
    }

    function expectNothingDue(invoice: Awaited<ReturnType<typeof invoiceRow>>) {
      expect(invoice.status).toBe('PAID');
      expect([
        invoice.total_net.toFixed(2),
        invoice.total_tax.toFixed(2),
        invoice.total_gross.toFixed(2),
      ]).toEqual(['0.00', '0.00', '0.00']);
      expect(invoice.snapshot).toMatchObject({
        total_net: '0.00',
        total_tax: '0.00',
        total_gross: '0.00',
      });
    }

    async function issueSalesInvoice(orderId: string) {
      const draft = await post(
        `/sales-orders/${orderId}/create-invoice`,
      ).expect(201);
      await api()
        .put(`/api/sales/invoices/${draft.body.id}/finalize`)
        .set('Authorization', owner)
        .expect(200);
      return invoiceRow(draft.body.id);
    }

    const items = [
      ...small(0.03, 20, 7),
      ...small(0.05, 10, 7),
      {
        description: 'Discounted',
        quantity: 3,
        unit_price: 33.33,
        tax_rate: 20,
        line_discount_type: 'PERCENTAGE',
        line_discount_value: 7.5,
      },
    ];
    // 20 %: 0.21 + 92.49 = 92.70 net, 18.54 VAT. 10 %: 0.35 net, 0.04 VAT.
    const TOTAL = '111.63';

    it('sales order with 20 % and 10 %, small and discounted lines: 100 % is the invoice total, 0.00 due', async () => {
      const orderId = await salesOrder(items);
      const tooMuch = await post('/down-payments', {
        salesOrderId: orderId,
        amount: 111.64,
      }).expect(422);
      expect(tooMuch.body.code).toBe('DOWN_PAYMENT_EXCEEDS_TOTAL');

      const asked = await paidAsk({ salesOrderId: orderId, percent: 100 });
      expect(asked.gross).toBe(TOTAL);

      expectNothingDue(await issueSalesInvoice(orderId));
    });

    it('30 % and then a fixed amount for the rest add up to the invoice, 0.00 due', async () => {
      const orderId = await salesOrder(items);
      const first = await paidAsk({ salesOrderId: orderId, percent: 30 });
      expect(first.gross).toBe('33.49');
      await paidAsk({ salesOrderId: orderId, amount: 78.14 });

      expectNothingDue(await issueSalesInvoice(orderId));
    });

    it('workshop order with net and gross priced lines: 100 % is the invoice total, 0.00 due', async () => {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin: 'WVWAUT47240000001',
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: customerId,
        },
      });
      const order = await post('/workshop/orders', {
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      }).expect(201);
      const orderPath = `/api/workshop/orders/${order.body.id}`;
      const task = await post(`/workshop/orders/${order.body.id}/tasks`, {
        title: 'Service',
      }).expect(201);
      const line = (itemNo: string, unitPrice: number, taxRate: number) => ({
        type: 'LABOR',
        itemNo,
        description: itemNo,
        qty: 1,
        unitPrice,
        taxRate,
      });
      await api()
        .patch(`${orderPath}/tasks/${task.body.id}/line-items`)
        .set('Authorization', owner)
        .send({
          expectedLineItemsVersion: 0,
          items: [
            line('A', 0.03, 20),
            line('B', 0.03, 20),
            line('C', 0.03, 20),
            line('D', 0.05, 10),
            { ...line('E', 8.33, 20), grossUnitPrice: 10 },
          ],
        })
        .expect(200);

      const asked = await paidAsk({
        workshopOrderId: order.body.id,
        percent: 100,
      });

      await api()
        .patch(`${orderPath}/tasks/${task.body.id}`)
        .set('Authorization', owner)
        .send({ status: 'DONE' })
        .expect(200);
      const draft = await post('/invoices/drafts', {
        workshopOrderId: order.body.id,
      }).expect(201);
      expect(Number(draft.body.total_gross).toFixed(2)).toBe(asked.gross);
      await api()
        .patch(`/api/invoices/${draft.body.id}/issue`)
        .set('Authorization', owner)
        .expect(200);
      expectNothingDue(await invoiceRow(draft.body.id));
    });
  });

  /** AUT-4689: cancelling the order with its down payment. */
  describe('cancelled order', () => {
    let vins = 0;

    async function carSaleWithDownPayment(paid: boolean) {
      const vehicleId = await stockVehicle(
        `WVWAUT4689000000${++vins}`.slice(0, 17),
      );
      const saleId = (
        await post('/vehicle-sales', {
          vehicle_id: vehicleId,
          customer_id: customerId,
          sale_price: 9000,
        }).expect(201)
      ).body.id as string;
      const asked = await post('/down-payments', {
        vehicleSaleId: saleId,
        amount: 5000,
      }).expect(201);
      const invoiceId = asked.body.invoiceId as string;
      if (paid) await pay(invoiceId, '5000.00');
      return { saleId, invoiceId };
    }

    const cancelSale = (saleId: string, answer?: string, bearer = owner) =>
      post(
        `/vehicle-sales/${saleId}/cancel`,
        { reason: 'Customer withdrew', down_payment_resolution: answer },
        bearer,
      );

    const creditNotesOf = (invoiceId: string) =>
      prisma.creditNote.findMany({
        where: { original_invoice_id: invoiceId },
      });

    async function openRow(invoiceId: string) {
      const list = await api()
        .get('/api/finance/receivables')
        .query({ customerId, limit: 100, creditOnly: true })
        .set('Authorization', owner)
        .expect(200);
      return (list.body.data as { id: string }[]).find(
        (row) => row.id === invoiceId,
      );
    }

    it('5,000 paid, pay back: refused without an answer, then credit note and open payout of 5,000', async () => {
      const { saleId, invoiceId } = await carSaleWithDownPayment(true);

      const refused = await cancelSale(saleId).expect(422);
      expect(refused.body.code).toBe('DOWN_PAYMENT_RESOLUTION_REQUIRED');
      const sale = () =>
        prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } });
      expect((await sale()).status).toBe('DRAFT');
      expect(await creditNotesOf(invoiceId)).toEqual([]);

      await cancelSale(saleId, 'PAY_BACK').expect(201);

      expect((await sale()).status).toBe('CANCELLED');
      const [note, ...others] = await creditNotesOf(invoiceId);
      expect(others).toEqual([]);
      expect(note.status).toBe('FINALIZED');
      expect(note.total_gross.toFixed(2)).toBe('5000.00');
      expect(await openRow(invoiceId)).toMatchObject({
        customerCredit: '5000.00',
        payoutOpen: true,
      });

      await post(`/invoices/${invoiceId}/credit-payouts`, {
        amount: '5000.00',
        bookingDate: viennaToday(),
        reference: 'Paid back',
        payoutWay: 'BANK_TRANSFER',
        reason: 'Wunsch des Kunden',
        idempotencyKey: randomUUID(),
      }).expect(201);
      expect(await openRow(invoiceId)).toBeUndefined();
    });

    it('keep as credit: the 5,000 pays another invoice of the customer', async () => {
      const { saleId, invoiceId } = await carSaleWithDownPayment(true);
      await cancelSale(saleId, 'KEEP_AS_CREDIT').expect(201);
      expect(await openRow(invoiceId)).toMatchObject({
        customerCredit: '5000.00',
        payoutOpen: false,
      });

      const draft = await post(
        `/sales-orders/${await engineOrder()}/create-invoice`,
      ).expect(201);
      const target = draft.body.id as string;
      await api()
        .put(`/api/sales/invoices/${target}/finalize`)
        .set('Authorization', owner)
        .expect(200);
      await post(`/invoices/${invoiceId}/credit-offsets`, {
        targetInvoiceId: target,
        amount: '4000.00',
        bookingDate: viennaToday(),
        idempotencyKey: randomUUID(),
      }).expect(201);

      expect((await invoiceRow(target)).status).toBe('PAID');
      expect(await openRow(invoiceId)).toMatchObject({
        customerCredit: '1000.00',
      });
    });

    it('unpaid down payment: credited without a question, nothing open', async () => {
      const { saleId, invoiceId } = await carSaleWithDownPayment(false);

      await cancelSale(saleId).expect(201);

      expect(await creditNotesOf(invoiceId)).toHaveLength(1);
      expect(await openRow(invoiceId)).toBeUndefined();
    });

    it('sales order of parts: same question, credit note and open payout', async () => {
      const { orderId, invoiceId } = await paidDownPayment();
      const cancel = (answer?: string) =>
        post(`/sales-orders/${orderId}/cancel`, {
          reason: 'Customer withdrew',
          down_payment_resolution: answer,
        });

      const refused = await cancel().expect(422);
      expect(refused.body.code).toBe('DOWN_PAYMENT_RESOLUTION_REQUIRED');
      const order = () =>
        prisma.salesOrder.findFirstOrThrow({ where: { id: orderId } });
      expect((await order()).status).not.toBe('CANCELLED');

      await cancel('PAY_BACK').expect(200);

      expect((await order()).status).toBe('CANCELLED');
      expect(await creditNotesOf(invoiceId)).toHaveLength(1);
      expect(await openRow(invoiceId)).toMatchObject({
        customerCredit: '1500.00',
        payoutOpen: true,
      });
    });

    it('credits the down payment while a dunning approval holds the finance settings', async () => {
      const { saleId, invoiceId } = await carSaleWithDownPayment(false);

      const cancelled = await sendWhileDunningHoldsSettings(
        { prisma: basePrisma, tenantPrisma: prisma, tenantId, invoiceId },
        () => cancelSale(saleId),
      );

      expect(cancelled.status).toBe(201);
      expect(await creditNotesOf(invoiceId)).toHaveLength(1);
    }, 30_000);

    it('sales staff cannot cancel an order whose down payment has to be credited', async () => {
      const { saleId, invoiceId } = await carSaleWithDownPayment(false);

      const refused = await cancelSale(saleId, undefined, sales).expect(403);

      expect(refused.body.code).toBe('DOWN_PAYMENT_CREDIT_NOT_ALLOWED');
      expect(
        await prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } }),
      ).toMatchObject({ status: 'DRAFT' });
      expect(await creditNotesOf(invoiceId)).toEqual([]);
    });
  });
});
