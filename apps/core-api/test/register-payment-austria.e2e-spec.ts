import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { RksvMode, TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { RegisterRecoveryService } from '../src/cash-register/payment/register-recovery.service.js';
import { RegisterSigningService } from '../src/cash-register/payment/register-signing.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import {
  createAustrianProvider,
  deleteAustrianRegisterData,
  setUpAustrianRegister,
} from './helpers/austrian-register-fixtures.js';
import { createRoleBearer } from './helpers/role-session.js';
import { normalizePdfText, readPdfText } from './pdf-text-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const FAILED = 'Sicherheitseinrichtung ausgefallen';
const HOUR = 60 * 60_000;

/** AUT-4499: payments at an Austrian register (cases of the Austrian spec), fake provider. */
describe('Austrian register payments (e2e)', () => {
  const austria = createAustrianProvider();
  const { fake } = austria;
  let suite: AccountingInvoiceSuite;
  let registerId: string;
  let base: string;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite(
      'aut4499',
      'AT',
      austria.configure,
    );
    await suite.tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
    registerId = await setUpAustrianRegister(
      suite.app,
      suite.authToken,
      suite.siteId,
    );
    base = `/api/sites/${suite.siteId}/register-payments`;
  });

  beforeEach(() => {
    fake.state.unreachable = false;
    fake.state.substituteSignature = false;
    fake.state.signingDown = false;
  });

  // Every test starts without receipts that still wait.
  afterEach(async () => {
    fake.state.unreachable = false;
    fake.state.signingDown = false;
    await recover();
  });

  afterAll(async () => {
    await deleteAustrianRegisterData(suite.prisma, suite.tenant.tenantId);
    await teardownTestApp(suite.app);
    austria.restoreEnv();
  });

  const api = (method: 'get' | 'post', path: string, token = suite.authToken) =>
    request(suite.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);

  const post = (path: string, body: object = {}, token = suite.authToken) =>
    api('post', `${base}${path}`, token).send(body);

  const recover = (later = 5 * 60_000) =>
    suite.app
      .get(RequestContextService)
      .runAsWorker(
        suite.tenant.tenantId,
        () =>
          suite.app
            .get(RegisterRecoveryService)
            .runTenant(suite.tenant.tenantId, new Date(Date.now() + later)),
        { workerId: 'e2e' },
      );

  /** Two hours of labor at 20 %: 50 makes 120.00, 25 makes 60.00. */
  const invoice = async (unitPrice = 50) =>
    await suite.createInvoice(true, unitPrice);

  async function open(invoiceIds: string[]) {
    const response = await post(`/registers/${registerId}`, {
      idempotencyKey: randomUUID(),
      invoiceIds,
    }).expect(200);
    return response.body as { id: string };
  }

  async function pay(lines: [string, string][], cash: string, card = '0.00') {
    const { id } = await open(lines.map(([invoiceId]) => invoiceId));
    const response = await post(`/${id}/pay`, {
      lines: lines.map(([invoiceId, amount]) => ({ invoiceId, amount })),
      cashAmount: cash,
      cardAmount: card,
    }).expect(200);
    return response.body as {
      id: string;
      state: string;
      signatureFailed: boolean;
      qrCodeData: string | null;
    };
  }

  const movement = (id: string) =>
    suite.tenantPrisma.cashMovement.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id },
    });

  const invoiceStatus = async (id: string) =>
    (
      await suite.tenantPrisma.invoice.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId, id },
      })
    ).status;

  const paymentsOf = async (invoiceId: string) =>
    (
      await suite.tenantPrisma.payment.findMany({
        where: { tenant_id: suite.tenant.tenantId, invoice_id: invoiceId },
      })
    )
      .map((row) => `${row.method} ${row.amount.toFixed(2)} ${row.status}`)
      .sort();

  /** What the provider holds for one movement: the receipt id is the movement id. */
  const atProvider = (id: string) =>
    [...fake.receipts.values()].flat().filter((receipt) => receipt._id === id);

  const sends = (id: string) =>
    fake.calls.filter(
      (call) => call.method === 'PUT' && call.path.endsWith(`/receipt/${id}`),
    );

  async function printed(id: string) {
    const response = await post(`/${id}/receipt/print`, { format: 'THERMAL' })
      .responseType('blob')
      .expect(200);
    return normalizePdfText((await readPdfText(response.body as Buffer)).text);
  }

  const expectedCash = async () => {
    const book = await api(
      'get',
      `/api/sites/${suite.siteId}/cash-book`,
    ).expect(200);
    const registers = (
      book.body as { registers: { id: string; expectedCash: string }[] }
    ).registers;
    return Number(registers.find((row) => row.id === registerId)!.expectedCash);
  };

  it('A1: WHEN 120.00 at 20 % is paid in cash THEN ZERO 120.00 is signed, the invoice is paid and the receipt names it', async () => {
    const paidInvoice = await invoice();

    const paid = await pay([[paidInvoice.id, '120.00']], '120.00');

    expect(paid).toMatchObject({ state: 'SIGNED', signatureFailed: false });
    expect(paid.qrCodeData).toContain('_R1-AT1_');
    expect(sends(paid.id)).toHaveLength(1);
    expect(sends(paid.id)[0].body).toMatchObject({
      receipt_type: 'NORMAL',
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '120.00' }],
          amounts_per_payment_type: [
            { payment_type: 'CASH', amount: '120.00' },
          ],
        },
      },
    });
    expect(await invoiceStatus(paidInvoice.id)).toBe('PAID');
    const text = await printed(paid.id);
    expect(text).toContain('Kassenbeleg');
    expect(text).toContain('Umsatzsteuer siehe Rechnung');
    expect(text).toContain('Beleg Nr.');
    expect(text).not.toContain(FAILED);
    expect(text).not.toContain('0 %');
    expect(await printed(paid.id)).toContain('Kopie');
  });

  it('A3: WHEN a sales invoice with 20 % and 10 % lines is paid THEN it is accepted as one ZERO amount', async () => {
    const order = await api('post', '/api/sales-orders')
      .send({
        customer_id: suite.customerId,
        items: [20, 10].map((tax_rate) => ({
          description: `Part ${tax_rate}`,
          quantity: 1,
          unit_price: 100,
          tax_rate,
        })),
      })
      .expect(201);
    // The accounting profile needs an account for the reduced rate.
    const profile =
      await suite.tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const rules = profile.mapping_rules as object[];
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: {
        mapping_rules: [
          ...rules,
          ...rules.map((rule) => ({
            ...rule,
            taxRate: '10.00',
            revenueAccount: '8410',
          })),
        ],
      },
    });
    await suite.tenantPrisma.salesOrder.updateMany({
      where: { tenant_id: suite.tenant.tenantId, id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await api(
      'post',
      `/api/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    await request(suite.app.getHttpServer())
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);

    const paid = await pay(
      [[draft.body.id as string, '230.00']],
      '0.00',
      '230.00',
    );

    expect(paid.state).toBe('SIGNED');
    expect(sends(paid.id)[0].body).toMatchObject({
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '230.00' }],
          amounts_per_payment_type: [
            { payment_type: 'NON_CASH', amount: '230.00' },
          ],
        },
      },
    });
  });

  it('A4: WHEN 150.00 for two invoices is paid with 120 cash and 30 card THEN one receipt, two lines and three payments', async () => {
    const [first, second] = [await invoice(50), await invoice(25)];

    const paid = await pay(
      [
        [first.id, '100.00'],
        [second.id, '50.00'],
      ],
      '120.00',
      '30.00',
    );

    expect(atProvider(paid.id)).toHaveLength(1);
    const sent = sends(paid.id)[0].body as {
      schema: {
        standard_v1: {
          line_items: unknown[];
          amounts_per_payment_type: unknown[];
        };
      };
    };
    expect(sent.schema.standard_v1.line_items).toHaveLength(2);
    expect(sent.schema.standard_v1.amounts_per_payment_type).toHaveLength(2);
    expect([
      ...(await paymentsOf(first.id)),
      ...(await paymentsOf(second.id)),
    ]).toHaveLength(3);
  });

  it('A5: WHEN the provider is not reachable THEN the payment counts, the receipt says so and it is signed later with the same id', async () => {
    const paidInvoice = await invoice();
    fake.state.unreachable = true;

    const paid = await pay([[paidInvoice.id, '120.00']], '120.00');

    expect(paid).toMatchObject({
      state: 'UNSIGNED_REPLAY_PENDING',
      signatureFailed: true,
      qrCodeData: FAILED,
    });
    expect(await invoiceStatus(paidInvoice.id)).toBe('PAID');
    const before = await printed(paid.id);
    expect(before).toContain(FAILED);
    expect(before).toContain('ACP-Nr.');
    expect(before).not.toContain('Beleg Nr.');
    const stored = await movement(paid.id);

    fake.state.unreachable = false;
    await recover(HOUR);

    expect((await movement(paid.id)).signing_state).toBe('SIGNED');
    expect((await movement(paid.id)).request_body).toEqual(stored.request_body);
    expect(atProvider(paid.id)).toHaveLength(1);
    expect(await printed(paid.id)).not.toContain(FAILED);
  });

  it('A6: WHEN two payments are taken during an outage THEN they are signed in their original order', async () => {
    fake.state.unreachable = true;
    const first = await pay([[(await invoice()).id, '120.00']], '120.00');
    const second = await pay([[(await invoice()).id, '120.00']], '120.00');
    expect(second.state).toBe('UNSIGNED_REPLAY_PENDING');

    fake.state.unreachable = false;
    await recover(HOUR);

    const order = [...fake.receipts.values()]
      .flat()
      .map((receipt) => receipt._id)
      .filter((id) => id === first.id || id === second.id);
    expect(order).toEqual([first.id, second.id]);
  });

  it('A7: WHEN the provider signs with signed false THEN the receipt is stored with the note and not sent again', async () => {
    fake.state.substituteSignature = true;

    const paid = await pay([[(await invoice()).id, '120.00']], '120.00');

    expect(paid).toMatchObject({ state: 'SIGNED', signatureFailed: true });
    expect(await printed(paid.id)).toContain(FAILED);
    await recover(HOUR);
    expect(sends(paid.id)).toHaveLength(1);
  });

  it('A8: WHEN an outage lasts 25 hours THEN the report is due, and it goes through the provider or is recorded by hand', async () => {
    const registersUrl = `/api/sites/${suite.siteId}/cash-registers`;
    const outage = async () => {
      const response = await api('get', registersUrl).expect(200);
      const body = response.body as {
        registers: {
          id: string;
          state: string;
          outage?: { reportDue: boolean; reportedManually: boolean };
        }[];
      };
      return body.registers.find((row) => row.id === registerId)!;
    };
    const report = (body: object = {}) =>
      api('post', `${registersUrl}/${registerId}/outage-report`).send(body);
    const backdate = () =>
      suite.tenantPrisma.registerOutage.updateMany({
        where: {
          tenant_id: suite.tenant.tenantId,
          kind: 'PROVIDER',
          ended_at: null,
        },
        data: { started_at: new Date(Date.now() - 25 * HOUR) },
      });

    fake.state.unreachable = true;
    await pay([[(await invoice()).id, '120.00']], '120.00');
    await backdate();
    expect((await outage()).outage).toMatchObject({ reportDue: true });

    // The provider does not answer: the owner is told to report by hand.
    expect((await report().expect(200)).body).toEqual({ reported: false });
    await report({ reportedAt: new Date().toISOString() }).expect(200);
    expect((await outage()).outage).toMatchObject({
      reportDue: false,
      reportedManually: true,
    });

    fake.state.unreachable = false;
    await recover(HOUR);
    await report({ reportedAt: new Date().toISOString() }).expect(200);
    await report().expect(409);

    // A second outage, reported while the provider's register API answers.
    fake.state.unreachable = true;
    await pay([[(await invoice()).id, '120.00']], '120.00');
    await backdate();
    fake.state.unreachable = false;
    expect((await report().expect(200)).body).toEqual({ reported: true });
    expect((await outage()).state).toBe('OUTAGE');
    // A reported outage does not stop payments.
    const unpaid = await invoice();
    const settlement = await api(
      'get',
      `/api/invoices/${unpaid.id}/settlement`,
    ).expect(200);
    expect(settlement.body).toMatchObject({ fiscalisationBlocker: null });
    const during = await pay([[unpaid.id, '120.00']], '120.00');
    expect(['SIGNED', 'UNSIGNED_REPLAY_PENDING']).toContain(during.state);
    await recover(HOUR);
    expect((await outage()).state).toBe('ACTIVE');
  });

  it('A8: WHEN the outage is reported and signing still fails THEN it stays reported as running, until a receipt is signed', async () => {
    const providerState = () => [...fake.registers.values()][0].state;
    const latestOutage = () =>
      suite.tenantPrisma.registerOutage.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId, kind: 'PROVIDER' },
        orderBy: { createdAt: 'desc' },
      });
    fake.state.signingDown = true;
    const paid = await pay([[(await invoice()).id, '120.00']], '120.00');
    await api(
      'post',
      `/api/sites/${suite.siteId}/cash-registers/${registerId}/outage-report`,
    )
      .send({})
      .expect(200, { reported: true });

    await recover(HOUR);

    expect((await movement(paid.id)).signing_state).toBe(
      'UNSIGNED_REPLAY_PENDING',
    );
    expect(providerState()).toBe('OUTAGE');
    expect(await latestOutage()).toMatchObject({
      ended_at: null,
      end_reported_at: null,
    });

    fake.state.signingDown = false;
    await recover(HOUR);

    expect((await movement(paid.id)).signing_state).toBe('SIGNED');
    expect(providerState()).toBe('INITIALIZED');
    expect((await latestOutage()).end_reported_at).not.toBeNull();
  });

  it('A13: WHEN a payment of 120.00 is corrected THEN a CANCELLATION of -120.00 is signed and the invoice is open', async () => {
    const paidInvoice = await invoice();
    const paid = await pay([[paidInvoice.id, '120.00']], '120.00');

    const corrected = await post(`/${paid.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Falsch',
    }).expect(200);

    expect(sends(corrected.body.id)[0].body).toMatchObject({
      receipt_type: 'CANCELLATION',
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '-120.00' }],
        },
      },
    });
    expect(await invoiceStatus(paidInvoice.id)).not.toBe('PAID');
    expect(await printed(corrected.body.id as string)).toContain('Stornobeleg');
  });

  it('A17: WHEN the server stops after PENDING THEN the job reads by id, sends once, else waits for signing', async () => {
    const stopped = async () => {
      const signing = jest
        .spyOn(suite.app.get(RegisterSigningService), 'sign')
        .mockImplementationOnce(() => Promise.resolve());
      const paid = await pay([[(await invoice()).id, '120.00']], '120.00');
      signing.mockRestore();
      expect(paid.state).toBe('PENDING');
      return paid.id;
    };

    const reachable = await stopped();
    await recover();
    expect((await movement(reachable)).signing_state).toBe('SIGNED');
    expect(sends(reachable)).toHaveLength(1);
    expect(
      fake.calls.some(
        (call) =>
          call.method === 'GET' && call.path.endsWith(`/receipt/${reachable}`),
      ),
    ).toBe(true);

    const unreachable = await stopped();
    fake.state.unreachable = true;
    await recover();
    expect((await movement(unreachable)).signing_state).toBe(
      'UNSIGNED_REPLAY_PENDING',
    );
  });

  it('A18: WHEN payment and correction happen during an outage THEN NORMAL is signed before CANCELLATION', async () => {
    const paidInvoice = await invoice();
    fake.state.unreachable = true;
    const paid = await pay([[paidInvoice.id, '120.00']], '120.00');
    const corrected = await post(`/${paid.id}/correct`, {
      idempotencyKey: randomUUID(),
      reason: 'Falsch',
    }).expect(200);
    expect(corrected.body.state).toBe('UNSIGNED_REPLAY_PENDING');

    fake.state.unreachable = false;
    await recover(HOUR);

    const order = [...fake.receipts.values()]
      .flat()
      .filter((receipt) => [paid.id, corrected.body.id].includes(receipt._id))
      .map((receipt) => receipt.receipt_type);
    expect(order).toEqual(['NORMAL', 'CANCELLATION']);
    expect(await invoiceStatus(paidInvoice.id)).not.toBe('PAID');
  });

  it('A19: WHEN a zero receipt is created THEN 0.00 is signed and printed, without payment or change of cash', async () => {
    const cash = await expectedCash();
    const payments = await suite.tenantPrisma.payment.count({
      where: { tenant_id: suite.tenant.tenantId },
    });
    const key = randomUUID();

    const zero = await post(`/registers/${registerId}/zero-receipt`, {
      idempotencyKey: key,
    }).expect(200);
    const again = await post(`/registers/${registerId}/zero-receipt`, {
      idempotencyKey: key,
    }).expect(200);

    expect(again.body.id).toBe(zero.body.id);
    expect(zero.body).toMatchObject({ state: 'SIGNED', zeroReceipt: true });
    expect(sends(zero.body.id)).toHaveLength(1);
    expect(sends(zero.body.id)[0].body).toMatchObject({
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '0.00' }],
        },
      },
    });
    expect(await printed(zero.body.id as string)).toContain('Nullbeleg');
    expect(await expectedCash()).toBe(cash);
    expect(
      await suite.tenantPrisma.payment.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(payments);
  });

  it('A21: WHEN an old-system invoice of 250.00 is paid in cash THEN ZERO 250.00 with the old number, without invoice or payment', async () => {
    const cash = await expectedCash();
    const counts = async () => [
      await suite.tenantPrisma.invoice.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
      await suite.tenantPrisma.payment.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ];
    const before = await counts();

    const booked = await api(
      'post',
      `/api/sites/${suite.siteId}/cash-book/registers/${registerId}/old-payments`,
    )
      .send({
        idempotencyKey: randomUUID(),
        customerName: 'Erika Beispiel',
        documents: [
          { number: 'ALT-250', date: viennaToday(), amount: '250.00' },
        ],
        tender: 'CASH',
      })
      .expect(200);

    const [id] = (booked.body as { ids: string[] }).ids;
    expect((await movement(id)).signing_state).toBe('SIGNED');
    expect(sends(id)[0].body).toMatchObject({
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '250.00' }],
          line_items: [{ text: expect.stringContaining('ALT-250') }],
        },
      },
    });
    expect(await counts()).toEqual(before);
    expect(await expectedCash()).toBe(cash + 250);
  });

  it('WHEN a customer credit is paid out THEN -30.00 is signed at the register', async () => {
    const credited = await invoice();
    await pay([[credited.id, '120.00']], '120.00');
    const row = await suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, id: credited.id },
    });
    await suite.tenantPrisma.payment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: credited.id,
        site_id: suite.siteId,
        legal_entity_id: row.legal_entity_id!,
        status: 'SETTLED',
        method: 'CASH',
        amount: '30.00',
        currency: 'EUR',
        idempotency_key: `credit:${randomUUID()}`,
        request_hash: 'credit-seed',
      },
    });

    await api(
      'post',
      `/api/invoices/${credited.id}/credit-payouts`,
      suite.accountingToken,
    )
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount: '30.00',
        reference: 'Rueckzahlung',
        payoutWay: 'CASH',
        registerId,
      })
      .expect(201);

    const refund = await suite.tenantPrisma.payment.findFirstOrThrow({
      where: {
        tenant_id: suite.tenant.tenantId,
        invoice_id: credited.id,
        method: 'CREDIT_REFUND',
      },
    });
    expect((await movement(refund.cash_movement_id!)).signing_state).toBe(
      'SIGNED',
    );
    expect(sends(refund.cash_movement_id!)[0].body).toMatchObject({
      schema: {
        standard_v1: {
          amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '-30.00' }],
        },
      },
    });
  });

  it('WHEN a mechanic asks for a zero receipt or a cashier reports an outage THEN 403', async () => {
    const bearer = (role: TenantMemberRole) =>
      createRoleBearer(
        suite.app,
        suite.prisma,
        suite.tenant,
        suite.siteId,
        role,
      );
    const mechanic = await bearer(TenantMemberRole.TECH);
    const accounting = await bearer(TenantMemberRole.ACCOUNTING);

    await post(
      `/registers/${registerId}/zero-receipt`,
      { idempotencyKey: randomUUID() },
      mechanic,
    ).expect(403);
    await api(
      'post',
      `/api/sites/${suite.siteId}/cash-registers/${registerId}/outage-report`,
      accounting,
    )
      .send({})
      .expect(403);
  });

  it('WHEN the payment kind of an Austrian payment is changed THEN it is refused, nothing is booked and the next payment is signed', async () => {
    const paid = await pay([[(await invoice()).id, '120.00']], '120.00');
    const movements = () =>
      suite.tenantPrisma.cashMovement.count({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const before = await movements();

    const refused = await api(
      'post',
      `/api/sites/${suite.siteId}/cash-book/movements/${paid.id}/payment-method`,
    )
      .send({ idempotencyKey: randomUUID(), kind: 'CARD', reason: 'Falsch' })
      .expect(422);

    expect(refused.body.code).toBe('CASH_REGISTER_NOT_AVAILABLE');
    expect(await movements()).toBe(before);
    const next = await pay([[(await invoice()).id, '120.00']], '120.00');
    expect(next.state).toBe('SIGNED');
  });

  it('WHEN the old settlement path is used at an Austrian register THEN it is refused', async () => {
    const open = await invoice();

    const refused = await api('post', `/api/invoices/${open.id}/settlement`)
      .send({
        idempotencyKey: randomUUID(),
        method: 'CASH',
        externalReceiptNumber: 'K-1',
        externalReceiptDate: viennaToday(),
      })
      .expect(422);

    expect(refused.body.code).toBe('FISCAL_PATH_DISABLED');
  });

  it('WHEN an invoice was paid at an external till before the register THEN payment and receipt number stay readable', async () => {
    const setMode = (rksv_mode: RksvMode) =>
      suite.tenantPrisma.legalEntity.updateMany({
        where: { tenant_id: suite.tenant.tenantId },
        data: { rksv_mode },
      });
    const old = await invoice();
    await setMode(RksvMode.REQUIRED_EXTERNAL_KASSE);
    await api('post', `/api/invoices/${old.id}/settlement`)
      .send({
        idempotencyKey: randomUUID(),
        method: 'CASH',
        externalReceiptNumber: 'K-ALT-1',
        externalReceiptDate: viennaToday(),
      })
      .expect(201);
    await setMode(RksvMode.REQUIRED_ACP_RKSV);

    const read = await api('get', `/api/invoices/${old.id}/settlement`).expect(
      200,
    );

    expect(read.body).toMatchObject({
      invoiceStatus: 'PAID',
      payment: { externalReceiptNumber: 'K-ALT-1', amount: '120.00' },
    });
  });
});
