import { RksvMode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { SETTLEMENT_ERROR_CODES } from '../src/settlement/settlement.constants.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { closeFinancePeriod } from './accounting-export-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Country = 'AT' | 'DE';

/** AUT-4344: cash and card payments for every VAT rate of the entity's country. */
describe('Settlement VAT rates (e2e)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4344');
    const rules = await suite.tenantPrisma.legalEntityAccountingProfile
      .findFirstOrThrow({ where: { tenant_id: suite.tenant.tenantId } })
      .then((profile) => profile.mapping_rules as Array<object>);
    const mappingRules = [20, 19, 13, 10, 7, 0].flatMap((rate) =>
      rules.map((rule) => ({
        ...rule,
        taxRate: rate.toFixed(2),
        revenueAccount: String(8400 + rate),
      })),
    );
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { mapping_rules: mappingRules, is_enabled: true },
    });
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const useEntity = (country: Country, mode: RksvMode) =>
    suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { country_iso: country, rksv_mode: mode },
    });

  const authorized = (req: request.Test) =>
    req.set('Authorization', `Bearer ${suite.authToken}`);

  const server = () => request(suite.app.getHttpServer());

  /** Counter-sale invoice with one € 100 net line per VAT rate. */
  async function createInvoice(rates: number[]) {
    const order = await authorized(server().post('/api/sales-orders'))
      .send({
        customer_id: suite.customerId,
        items: rates.map((tax_rate) => ({
          description: `Part ${tax_rate}`,
          quantity: 1,
          unit_price: 100,
          tax_rate,
        })),
      })
      .expect(201);
    await suite.tenantPrisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await authorized(
      server().post(`/api/sales-orders/${order.body.id}/create-invoice`),
    ).expect(201);
    const invoice = await authorized(
      server().put(`/api/sales/invoices/${draft.body.id}/finalize`),
    ).expect(200);
    return invoice.body as { id: string; total_gross: string };
  }

  const pay = (invoiceId: string, body: object = {}) =>
    authorized(server().post(`/api/invoices/${invoiceId}/settlement`)).send({
      idempotencyKey: randomUUID(),
      method: 'CASH',
      externalReceiptNumber: `K-${randomUUID().slice(0, 8)}`,
      externalReceiptDate: viennaToday(),
      ...body,
    });

  function expectPaidExternally(res: request.Response, amount: string) {
    expect(res.body.invoiceStatus).toBe('PAID');
    expect(res.body.payment).toEqual(
      expect.objectContaining({ status: 'SETTLED_EXTERNAL', amount }),
    );
  }

  const read = async (invoiceId: string) =>
    (
      await authorized(
        server().get(`/api/invoices/${invoiceId}/settlement`),
      ).expect(200)
    ).body as { outstanding: string; fiscalisationBlocker: string | null };

  const paymentsOf = (invoiceId: string) =>
    suite.tenantPrisma.payment.findMany({
      where: { tenant_id: suite.tenant.tenantId, invoice_id: invoiceId },
    });

  it('WHEN a mixed-rate invoice is paid in cash and by card THEN accounting still books each rate with its own amount', async () => {
    await useEntity('DE', RksvMode.REQUIRED_EXTERNAL_KASSE);
    const invoice = await createInvoice([19, 7]);

    await pay(invoice.id, { amount: '100.00' }).expect(201);
    const second = await pay(invoice.id, { method: 'CARD' }).expect(201);

    expect(second.body.invoiceStatus).toBe('PAID');
    expect(second.body.payment.amount).toBe('126.00');
    const today = viennaToday();
    const period = { dateFrom: today, dateTo: today };
    const legalEntity = await suite.tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId },
    });
    await closeFinancePeriod(suite.prisma, suite.tenant.tenantId, today);
    const scope = { ...period, legalEntityId: legalEntity.id };
    const preview = await authorized(
      server().post('/api/finance/accounting-exports/preview'),
    )
      .send(scope)
      .expect(200);
    const run = await authorized(
      server().post('/api/finance/accounting-exports'),
    ).send({
      ...scope,
      previewHash: preview.body.previewHash,
      profileVersion: preview.body.profileVersion,
      idempotencyKey: randomUUID(),
      acknowledgeOverlap: true,
    });
    expect(run.status).toBe(201);
    const file = await authorized(
      server().get(`/api/finance/accounting-exports/${run.body.id}/download`),
    )
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const rows = (file.body as Buffer).toString('latin1').split('\r\n');
    // One booking row per rate, on that rate's revenue account.
    expect(rows.filter((row) => row.includes('119,00'))).toEqual([
      expect.stringContaining('8419'),
    ]);
    expect(rows.filter((row) => row.includes('107,00'))).toEqual([
      expect.stringContaining('8407'),
    ]);
    // The export needs a closed period; later payments today need it open again.
    await seedTenantLockDate(suite.tenantPrisma, suite.tenant.tenantId, null);
  });

  it.each<[Country, number[], string]>([
    ['DE', [19], '119.00'],
    ['DE', [7], '107.00'],
    ['DE', [19, 7, 0], '326.00'],
    ['AT', [20], '120.00'],
    ['AT', [10], '110.00'],
    ['AT', [13], '113.00'],
    ['AT', [20, 10], '230.00'],
  ])(
    'WHEN an external register takes a %s invoice with rates %j THEN € %s is booked and the invoice is PAID',
    async (country, rates, gross) => {
      await useEntity(country, RksvMode.REQUIRED_EXTERNAL_KASSE);
      const invoice = await createInvoice(rates);

      expect((await read(invoice.id)).fiscalisationBlocker).toBeNull();
      const res = await pay(invoice.id).expect(201);

      expectPaidExternally(res, gross);
    },
  );

  it('WHEN a German company is paid for a workshop invoice issued at the 20% fallback rate THEN the external register payment is recorded', async () => {
    // AUT-4368: new workshop lines of a German company start at 19%, so the 20% invoice that
    // older lines produced is issued under the Austrian rates and paid as a German company.
    await useEntity('AT', RksvMode.REQUIRED_EXTERNAL_KASSE);
    const invoice = await suite.createInvoice();
    await useEntity('DE', RksvMode.REQUIRED_EXTERNAL_KASSE);
    const lines = await suite.tenantPrisma.invoiceItem.findMany({
      where: { tenant_id: suite.tenant.tenantId, invoice_id: invoice.id },
    });
    expect(lines.map((line) => Number(line.tax_rate))).toEqual([20]);

    const res = await pay(invoice.id).expect(201);

    expectPaidExternally(res, '120.00');
  });

  it('WHEN a rate is not allowed in the entity country THEN the payment is refused and nothing is written', async () => {
    await useEntity('AT', RksvMode.REQUIRED_EXTERNAL_KASSE);
    const invoice = await createInvoice([13]);
    await useEntity('DE', RksvMode.REQUIRED_EXTERNAL_KASSE);

    const res = await pay(invoice.id).expect(422);

    expect(res.body.code).toBe(
      SETTLEMENT_ERROR_CODES.VAT_CONTAINER_UNSUPPORTED,
    );
    expect(await paymentsOf(invoice.id)).toHaveLength(0);
  });

  it('WHEN ACCOUNTING pays a 19% invoice THEN the API returns 403 and nothing is written', async () => {
    await useEntity('DE', RksvMode.REQUIRED_EXTERNAL_KASSE);
    const invoice = await createInvoice([19]);

    await pay(invoice.id)
      .set('Authorization', `Bearer ${suite.accountingToken}`)
      .expect(403);

    expect(await paymentsOf(invoice.id)).toHaveLength(0);
  });

  it.each<[Country, number, string]>([
    ['DE', 19, 'ACP_COUNTRY'],
    ['AT', 10, 'ACP_VAT_RATE'],
  ])(
    'WHEN ACP fiscalises a %s invoice with %s%% THEN the read says %s before anything is typed and the payment is refused',
    async (country, rate, blocker) => {
      await useEntity(country, RksvMode.REQUIRED_ACP_RKSV);
      const invoice = await createInvoice([rate]);

      expect((await read(invoice.id)).fiscalisationBlocker).toBe(blocker);
      const res = await pay(invoice.id, {
        externalReceiptNumber: undefined,
        externalReceiptDate: undefined,
      }).expect(422);

      expect(res.body.code).toBe(
        SETTLEMENT_ERROR_CODES.VAT_CONTAINER_UNSUPPORTED,
      );
      expect(await paymentsOf(invoice.id)).toHaveLength(0);
    },
  );
});
