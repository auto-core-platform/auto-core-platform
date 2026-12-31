/**
 * AUT-4295 (ADR-0054 §4): lock-free preflight and atomic numbering on every issuing path. The
 * validator is replaced at its one network call, except for the cases that run the real service.
 * Includes the credit note paths (AUT-4296) and the collective invoice of counter sales (AUT-4542).
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import {
  decryptSecretEnvelope,
  secretEnvelopeContext,
} from '../src/common/crypto/secret-envelope.js';
import { EInvoiceValidator } from '../src/e-invoice/e-invoice-validator.js';
import type { EInvoiceProfile } from '../src/finance/einvoice/einvoice-profile.registry.js';
import {
  type EInvoiceValidationEvidence,
  validateEInvoiceCandidate,
} from '../src/finance/einvoice/einvoice-validator.client.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import {
  calendarDateInTimeZone,
  calendarYearInTimeZone,
} from '../src/sales/helpers/invoice-number.helpers.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { completeEInvoiceSeller } from './helpers/e-invoice-seller.js';
import { activateTestSite, runInTestSession } from './helpers/role-session.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import { createVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';
import {
  startValidator,
  type ValidatorProcess,
} from './support/kosit-validator.js';
import { teardownTestApp } from './test-lifecycle.js';

const PROFILE = 'XRECHNUNG_CII_3_0';

class FakeValidator extends EInvoiceValidator {
  calls: string[] = [];
  /** Runs while the validator "works", i.e. between the preflight and the commit. */
  hook: ((call: number) => Promise<void>) | undefined;
  serviceUrl: string | undefined;

  protected async request(
    _url: string,
    profile: EInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence> {
    this.calls.push(xml.toString('utf8'));
    const call = this.calls.length;
    const hook = this.hook;
    await hook?.(call);
    if (this.serviceUrl) {
      return validateEInvoiceCandidate(
        {
          serviceUrl: this.serviceUrl,
          fetchIdToken: async () => 'test-token',
          deadlineMs: 60_000,
        },
        profile,
        xml,
      );
    }
    return {
      decision: 'ACCEPT',
      xmlSha256: createHash('sha256').update(xml).digest('hex'),
      profileCode: profile.profileCode,
      profileVersion: profile.profileVersion,
      validatorVersion: profile.validatorVersion,
      bundleVersion: profile.bundleVersion,
      bundleSha256: profile.bundleSha256,
      reportSha256: 'a'.repeat(64),
      findings: [],
    };
  }
}

const validator = new FakeValidator();
const env = {
  url: process.env.E_INVOICE_VALIDATOR_URL,
  key: process.env.SECRET_ENCRYPTION_KEY,
};

describe('E-invoice preflight and atomic numbering (AUT-4295)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let customerId: string;
  let catalogItemId: string;
  let siteId: string;

  const http = () => suite.app.getHttpServer();
  const send = (method: 'post' | 'put' | 'patch', url: string) =>
    request(http())
      [method](url)
      .set('Authorization', `Bearer ${suite.authToken}`);

  beforeAll(async () => {
    process.env.E_INVOICE_VALIDATOR_URL = 'http://validator.test';
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    suite = await createVehicleStockSuite({
      configureModule: (builder) =>
        builder.overrideProvider(EInvoiceValidator).useValue(validator),
    });
    const { prisma, tenantId, legalEntityId } = suite;
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
      includeVehicleMargin: true,
    });
    await completeEInvoiceSeller(prisma, legalEntityId);
    // ADR-0054: numbering is configured before the first structured issue.
    await prisma.legalEntityFinanceSettings.upsert({
      where: {
        tenant_id_legal_entity_id: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
        },
      },
      create: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      update: {},
    });
    await prisma.legalEntityEInvoiceSetting.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        entitled: true,
        enabled: true,
        profile_codes: [PROFILE],
      },
    });
    customerId = (await seedInvoiceReadyCustomer(prisma, tenantId)).id;
    await prisma.customer.update({
      where: { id: customerId },
      data: {
        type: 'COMPANY',
        company_name: 'Muster Einkauf GmbH',
        address_country: 'DE',
        address_city: 'Berlin',
      },
    });
    for (const id of [customerId, suite.buyerId]) {
      await prisma.customer.update({
        where: { id },
        data: { address_country: 'DE' },
      });
    }

    siteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
      })
    ).id;
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4295-${randomUUID()}`,
        name: 'Bremsbelag',
        cost_price: 10,
        retail_price: 100,
        unit: 'pcs',
      },
    });
    catalogItemId = item.id;
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: `AUT4295-${randomUUID().slice(0, 8)}`,
        name: 'Lager',
        type: 'warehouse',
        site_id: siteId,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItemId,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 1000,
      },
    });
  }, 180_000);

  beforeEach(async () => {
    validator.calls = [];
    validator.hook = undefined;
    validator.serviceUrl = undefined;
    process.env.E_INVOICE_VALIDATOR_URL = 'http://validator.test';
    await requireProfile(customerId);
    await requireProfile(suite.buyerId);
  });

  afterAll(async () => {
    const { prisma } = suite;
    await prisma.eInvoiceDispatch.deleteMany();
    await prisma.eInvoiceValidation.deleteMany();
    await prisma.eInvoiceStage.deleteMany();
    await prisma.eInvoiceDocument.deleteMany();
    await teardownTestApp(suite.app, prisma);
    process.env.E_INVOICE_VALIDATOR_URL = env.url;
    process.env.SECRET_ENCRYPTION_KEY = env.key;
  });

  /** A complete XRechnung recipient; a test takes one fact away again. */
  async function requireProfile(
    id: string,
    changes: Record<string, unknown> = {},
  ) {
    const { prisma, tenantId, legalEntityId } = suite;
    const data = {
      customer_type: 'B2B' as const,
      established_in_germany: true,
      required_profile: PROFILE,
      electronic_address: 'eingang@kunde.example',
      electronic_address_scheme: 'EM',
      buyer_reference: '04011000-12345-34',
      ...changes,
    };
    await prisma.eInvoiceRecipientRequirement.upsert({
      where: {
        tenant_id_legal_entity_id_customer_id: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          customer_id: id,
        },
      },
      create: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        customer_id: id,
        ...data,
      },
      update: data,
    });
  }

  async function salesDraft(
    line: { catalog: boolean; quantity?: number } = { catalog: true },
  ) {
    const order = await send('post', '/api/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          {
            description: 'Bremsbelag',
            quantity: line.quantity ?? 1,
            unit_price: 100,
            tax_rate: 19,
            ...(line.catalog ? { catalog_item_id: catalogItemId } : {}),
          },
        ],
      })
      .expect(201);
    const invoice = await send(
      'post',
      `/api/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    const id = invoice.body.id as string;
    return {
      id,
      issue: () => send('put', `/api/sales/invoices/${id}/finalize`),
    };
  }

  async function workshopDraft(
    line: { type: 'LABOR' | 'FEE' } = { type: 'LABOR' },
  ) {
    const vehicle = await suite.prisma.vehicle.create({
      data: {
        tenant_id: suite.tenantId,
        vin: vin(randomUUID()),
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const order = await send('post', '/api/workshop/orders')
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const task = await send(
      'post',
      `/api/workshop/orders/${order.body.id}/tasks`,
    )
      .send({ title: 'Bremsen' })
      .expect(201);
    const taskUrl = `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`;
    await send('patch', `${taskUrl}/line-items`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: line.type,
            itemNo: 'LAB-001',
            description: 'Arbeit',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    await send('patch', taskUrl).send({ status: 'DONE' }).expect(200);
    const draft = await send('post', '/api/invoices/drafts')
      .send({ workshopOrderId: order.body.id })
      .expect(201);
    const id = draft.body.id as string;
    return { id, issue: () => send('patch', `/api/invoices/${id}/issue`) };
  }

  async function vehicleDraft() {
    const { received } = await suite.createAndReceive({
      vin: vin(randomUUID()),
      sellerType: 'VENDOR',
      price: 10000,
      extra: { tax_basis: 'VAT_SHOWN' },
    });
    const sale = await send('post', '/api/vehicle-sales')
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 11900,
      })
      .expect(201);
    const id = sale.body.id as string;
    return {
      id,
      issue: () => send('post', `/api/vehicle-sales/${id}/finalize`),
    };
  }

  /** Everything an aborted issue must leave untouched. */
  async function ledger() {
    const { prisma, tenantId } = suite;
    const where = { tenant_id: tenantId };
    return {
      counters: await prisma.invoiceSequence.findMany({
        where,
        select: { year: true, current: true },
      }),
      creditCounters: await prisma.creditNoteSequence.findMany({
        where,
        select: { year: true, current: true },
      }),
      numbered: await prisma.invoice.count({
        where: { ...where, invoice_number: { not: null } },
      }),
      documents: await prisma.eInvoiceDocument.count({ where }),
      stages: await prisma.eInvoiceStage.count({ where }),
      outbox: await prisma.eInvoiceDispatch.count({ where }),
    };
  }

  const bumpCounter = () =>
    suite.prisma.invoiceSequence.updateMany({
      where: { tenant_id: suite.tenantId },
      data: { current: { increment: 1 } },
    });

  async function stagedXmlOf(
    parent: { invoice_id: string } | { credit_note_id: string },
  ) {
    const document = await suite.prisma.eInvoiceDocument.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, ...parent },
      include: { stages: true, validations: true, dispatches: true },
    });
    const [stage] = document.stages;
    const xml = decryptSecretEnvelope(
      Buffer.from(stage.encrypted_bytes).toString('utf8'),
      secretEnvelopeContext('e-invoice-stage', suite.tenantId, document.id),
      Buffer.alloc(32, 7),
    );
    return { document, xml };
  }

  const stagedDocument = (invoiceId: string) =>
    stagedXmlOf({ invoice_id: invoiceId });

  type Draft = { id: string; issue: () => request.Test };
  type Path = 'sales' | 'workshop' | 'vehicle';

  const draftFor = (path: Path, unmapped = false): Promise<Draft> => {
    if (path === 'sales') return salesDraft({ catalog: !unmapped });
    if (path === 'workshop') {
      return workshopDraft({ type: unmapped ? 'FEE' : 'LABOR' });
    }
    return vehicleDraft();
  };

  async function assertDraftUntouched(path: Path, id: string) {
    const found =
      path === 'vehicle'
        ? await suite.prisma.vehicleSale.findFirstOrThrow({ where: { id } })
        : await suite.prisma.invoice.findFirstOrThrow({ where: { id } });
    expect(found.status).toBe('DRAFT');
  }

  const eInvoiceSwitch = (enabled: boolean) =>
    suite.prisma.legalEntityEInvoiceSetting.updateMany({
      where: { legal_entity_id: suite.legalEntityId },
      data: { enabled },
    });

  /** An invoice of two pieces, issued as a PDF unless the mandate already applies. */
  async function issuedOriginal(
    options: { structured?: boolean; catalog?: boolean } = {},
  ) {
    if (!options.structured) {
      await suite.prisma.eInvoiceRecipientRequirement.deleteMany({
        where: { customer_id: customerId },
      });
      await eInvoiceSwitch(false);
    }
    const sold = await salesDraft({
      catalog: options.catalog ?? true,
      quantity: 2,
    });
    await sold.issue().expect(200);
    await eInvoiceSwitch(true);
    return suite.prisma.invoice.findFirstOrThrow({
      where: { id: sold.id },
      include: { items: true },
    });
  }

  /** A draft credit note for one of the two pieces; the mandate applies to it. */
  async function creditFor(
    invoice: Awaited<ReturnType<typeof issuedOriginal>>,
  ) {
    const credit = await send(
      'post',
      `/api/invoices/${invoice.id}/credit-notes`,
    )
      .send({
        date: (invoice.snapshot as { date: string }).date,
        reason: 'Kratzer',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[0].id, quantity: '1' }],
      })
      .expect(201);
    await requireProfile(customerId);
    const id = credit.body.id as string;
    return {
      id,
      issue: () =>
        send('post', `/api/credit-notes/${id}/finalize`).send({
          expectedVersion: 1,
          idempotencyKey: `aut4296-${id}`,
        }),
    };
  }

  type Gap = {
    missing: string;
    path: Path | 'credit note';
    status: number;
    code: string;
  };
  const incomplete = { status: 422, code: 'E_INVOICE_FACTS_INCOMPLETE' };
  const unavailable = { status: 503, code: 'E_INVOICE_VALIDATOR_UNAVAILABLE' };
  const gaps: Gap[] = [
    ...(['sales', 'workshop', 'vehicle', 'credit note'] as const).flatMap(
      (path) => [
        { missing: 'endpoint scheme', path, ...incomplete },
        { missing: 'BT-10', path, ...incomplete },
        { missing: 'validator bundle', path, ...unavailable },
      ],
    ),
    // A vehicle sale line is always one piece, so it cannot miss its unit.
    { missing: 'unit mapping', path: 'sales', ...incomplete },
    { missing: 'unit mapping', path: 'workshop', ...incomplete },
    { missing: 'unit mapping', path: 'credit note', ...incomplete },
  ];

  async function takeAway(missing: string, id: string) {
    if (missing === 'endpoint scheme') {
      await requireProfile(id, { electronic_address_scheme: null });
    } else if (missing === 'BT-10') {
      await requireProfile(id, { buyer_reference: null });
    } else if (missing === 'validator bundle') {
      delete process.env.E_INVOICE_VALIDATOR_URL;
    }
  }

  async function assertGapBlocks({ missing, path, status, code }: Gap) {
    const draft =
      path === 'credit note'
        ? await creditFor(
            await issuedOriginal({ catalog: missing !== 'unit mapping' }),
          )
        : await draftFor(path, missing === 'unit mapping');
    await takeAway(missing, path === 'vehicle' ? suite.buyerId : customerId);
    const before = await ledger();

    const res = await draft.issue().expect(status);

    expect(res.body.code).toBe(code);
    expect(await ledger()).toEqual(before);
    if (path !== 'credit note') await assertDraftUntouched(path, draft.id);
  }

  it.each(gaps)('EI01: $path without $missing', assertGapBlocks);

  it('AUT-4507: refuses a trade-in on a sale that must be an e-invoice, for good', async () => {
    const draft = await vehicleDraft();
    await send('put', `/api/vehicle-sales/${draft.id}/trade-in`)
      .send({
        allowance: 5000,
        vin: vin(randomUUID()),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
      })
      .expect(200);
    const before = await ledger();

    const res = await draft.issue().expect(409);

    expect(res.body.code).toBe('E_INVOICE_TRADE_IN_UNSUPPORTED');
    expect(await ledger()).toEqual(before);
    await assertDraftUntouched('vehicle', draft.id);
  });

  /** A locked row would fail NOWAIT: nothing is held while the validator works. */
  const assertNothingLocked = (invoiceId: string) =>
    suite.basePrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE NOWAIT`;
      await tx.$queryRaw`SELECT id FROM legal_entity_finance_settings WHERE legal_entity_id = ${suite.legalEntityId} FOR UPDATE NOWAIT`;
    });

  it('AUT-4550: refuses money paid for the buyer on a sale that must be an e-invoice', async () => {
    const draft = await vehicleDraft();
    await send('post', `/api/vehicle-sales/${draft.id}/lines`)
      .send({
        line_type: 'REGISTRATION_FEE',
        description: 'Registration fee',
        unit_price_gross: 30,
        tax_rule: 'PASS_THROUGH',
        pass_through_reference: 'B-17',
        pass_through_confirmed: true,
      })
      .expect(201);
    const refused = await draft.issue().expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_PASS_THROUGH_E_INVOICE');
    await assertDraftUntouched('vehicle', draft.id);
  });

  it('AUT-4555: refuses NoVA on a sale that must be an e-invoice', async () => {
    // A NoVA line can only be added under an Austrian seller; the suite's e-invoice setup is German.
    const draft = await vehicleDraft();
    const setSellerCountry = (country_iso: 'AT' | 'DE') =>
      suite.prisma.legalEntity.update({
        where: { id: suite.legalEntityId },
        data: { country_iso },
      });
    await setSellerCountry('AT');
    await send('put', `/api/vehicle-sales/${draft.id}/nova-line`)
      .send({ source: 'MANUAL', amount: 100, source_text: 'Tax office' })
      .expect(200);
    await setSellerCountry('DE');

    const refused = await draft.issue().expect(422);

    expect(refused.body.code).toBe('VEHICLE_SALE_NOVA_E_INVOICE');
    await assertDraftUntouched('vehicle', draft.id);
  });

  async function assertIssuedOnce(path: Path) {
    const draft = await draftFor(path);
    validator.calls = [];
    validator.hook = () => assertNothingLocked(draft.id);

    const res = await draft.issue();

    expect([200, 201]).toContain(res.status);
    expect(validator.calls).toHaveLength(1);
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: {
        tenant_id: suite.tenantId,
        OR: [{ id: draft.id }, { vehicle_sale_id: draft.id }],
      },
    });
    const { document, xml } = await stagedDocument(invoice.id);
    expect(xml).toBe(validator.calls[0]);
    expect(xml).toContain(`<ram:ID>${invoice.invoice_number}</ram:ID>`);
    expect(document.xml_sha256).toBe(
      createHash('sha256').update(xml).digest('hex'),
    );
    expect(document.validations).toMatchObject([
      { outcome: 'ACCEPT', content_sha256: document.xml_sha256 },
    ]);
    expect(document.dispatches).toMatchObject([
      { operation: 'PUBLISH', state: 'PENDING' },
    ]);
    expect(invoice.snapshot).toMatchObject({
      e_invoice: { profile_code: PROFILE },
    });
  }

  async function assertSourceChangeRechecked() {
    const draft = await salesDraft();
    validator.hook = async (call) => {
      await assertNothingLocked(draft.id);
      if (call === 1) {
        await requireProfile(customerId, { buyer_reference: 'NEU-42' });
      }
    };

    await draft.issue().expect(200);

    expect(validator.calls).toHaveLength(2);
    const { xml } = await stagedDocument(draft.id);
    expect(xml).toBe(validator.calls[1]);
    expect(xml).toContain('<ram:BuyerReference>NEU-42</ram:BuyerReference>');
  }

  async function assertConcurrentIssueRechecked() {
    const first = await salesDraft();
    const second = await salesDraft();
    validator.hook = async (call) => {
      if (call === 1) await second.issue().expect(200);
    };

    await first.issue().expect(200);

    // First preflight, the whole concurrent issue, and the repeat.
    expect(validator.calls).toHaveLength(3);
    const [a, b] = await Promise.all(
      [second.id, first.id].map((id) => stagedDocument(id)),
    );
    expect(a.xml).not.toBe(b.xml);
  }

  async function assertParallelBounded() {
    const drafts = await Promise.all([salesDraft(), workshopDraft()]);
    drafts.push(await salesDraft());
    validator.calls = [];
    const before = await ledger();

    const results = await Promise.all(drafts.map((draft) => draft.issue()));

    const issued = results.filter((res) => res.status === 200).length;
    expect(issued).toBeGreaterThan(0);
    for (const res of results.filter((r) => r.status !== 200)) {
      expect(res.body.code).toBe('E_INVOICE_PREVIEW_STALE');
    }
    expect(validator.calls.length).toBeLessThanOrEqual(drafts.length * 2);
    const after = await ledger();
    expect(after.numbered).toBe(before.numbered + issued);
    expect(after.outbox).toBe(before.outbox + issued);
    // No gap: the counter stands at the highest number in use.
    const used = (
      await suite.prisma.invoice.findMany({
        where: { tenant_id: suite.tenantId, invoice_number: { not: null } },
        select: { invoice_number: true },
      })
    ).map((row) => Number(row.invoice_number!.split('-').pop()));
    expect(new Set(used).size).toBe(used.length);
    expect(after.counters.map((row) => row.current)).toEqual([
      Math.max(...used),
    ]);
  }

  async function assertNewYearRechecked() {
    const draft = await salesDraft();
    const year = calendarYearInTimeZone(new Date());
    // 23:59:30 and 00:00:30 in Europe/Vienna.
    jest.useFakeTimers({
      now: new Date(`${year}-12-31T22:59:30.000Z`),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    try {
      validator.hook = async (call) => {
        if (call === 1) {
          jest.setSystemTime(new Date(`${year}-12-31T23:00:30.000Z`));
        }
      };
      await draft.issue().expect(200);
    } finally {
      jest.useRealTimers();
    }

    expect(validator.calls).toHaveLength(2);
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: draft.id },
    });
    expect(invoice.invoice_number).toBe(`RE-${year + 1}-0001`);
    // The repeat numbers in the new year; the old year's counter did not move.
    expect((await ledger()).counters).toContainEqual({
      year: year + 1,
      current: 1,
    });
  }

  const stagedCreditNote = (creditNoteId: string) =>
    stagedXmlOf({ credit_note_id: creditNoteId });

  /** A second credit note takes the previewed number while the first is being validated. */
  async function assertCreditNumberRechecked() {
    const first = await creditFor(await issuedOriginal());
    const second = await creditFor(await issuedOriginal());
    validator.calls = [];
    validator.hook = async (call) => {
      if (call === 1) await second.issue().expect(201);
    };

    await first.issue().expect(201);

    // First preflight, the whole concurrent issue, and the repeat.
    expect(validator.calls).toHaveLength(3);
    const [{ xml }, note] = await Promise.all([
      stagedCreditNote(first.id),
      suite.prisma.creditNote.findFirstOrThrow({ where: { id: first.id } }),
    ]);
    expect(xml).toBe(validator.calls[2]);
    expect(xml).toContain(`<ram:ID>${note.credit_number}</ram:ID>`);
  }

  /** The preflight holds no lock, so a draft can change under it; then nothing is issued. */
  async function assertEditedCreditDraftRefused() {
    const draft = await creditFor(await issuedOriginal());
    validator.hook = async () => {
      await send('patch', `/api/credit-notes/${draft.id}`)
        .send({ expectedVersion: 1, reason: 'Neuer Grund' })
        .expect(200);
    };
    const before = await ledger();

    await draft.issue().expect(409);

    expect(await ledger()).toEqual(before);
  }

  /** The pinned rules themselves; prints the measured preflight and commit times. */
  async function assertRealRulesAccept() {
    const service: ValidatorProcess = await startValidator();
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      validator.serviceUrl = service.url;
      const draft = await salesDraft();

      await draft.issue().expect(200);

      const line = log.mock.calls
        .map(([message]) => String(message))
        .find((message) => message.startsWith('E-invoice issued'));
      expect(line).toMatch(/preflight \d+ ms, commit transaction \d+ ms/);
      process.stdout.write(`${line}\n`);
    } finally {
      log.mockRestore();
      service.stop();
    }
  }

  const preflightScenarios: Array<[string, () => Promise<void>]> = [
    ['a sales invoice validates once', () => assertIssuedOnce('sales')],
    ['a workshop invoice validates once', () => assertIssuedOnce('workshop')],
    ['a vehicle sale validates once', () => assertIssuedOnce('vehicle')],
    ['a source change repeats the preflight', assertSourceChangeRechecked],
    ['a concurrent issue repeats it', assertConcurrentIssueRechecked],
    ['parallel issuing stays bounded without gaps', assertParallelBounded],
    ['New Year repeats it for the new series', assertNewYearRechecked],
    ['the pinned KoSIT rules accept the bytes', assertRealRulesAccept],
    ['a taken credit number repeats it', assertCreditNumberRechecked],
    ['an edited credit draft is refused', assertEditedCreditDraftRefused],
  ];
  const drifts: Array<[string, () => Promise<unknown>, number]> = [
    ['the allocated number differs', bumpCounter, 2],
    [
      'the same number gives different bytes',
      () =>
        suite.prisma.legalEntity.update({
          where: { id: suite.legalEntityId },
          data: { seller_contact_name: `Kontakt ${randomUUID()}` },
        }),
      0,
    ],
  ];

  /** Counter, document and outbox go back together when the final bytes drift. */
  async function assertDriftRollsBack(
    _name: string,
    drift: () => Promise<unknown>,
    ownBumps: number,
  ) {
    const draft = await salesDraft();
    validator.hook = async () => {
      await drift();
    };
    const before = await ledger();

    const res = await draft.issue().expect(409);

    expect(res.body.code).toBe('E_INVOICE_PREVIEW_STALE');
    // Bounded: one repeat.
    expect(validator.calls).toHaveLength(2);
    // Only the drift itself moved the counter.
    expect(await ledger()).toEqual({
      ...before,
      counters: before.counters.map((row) => ({
        ...row,
        current: row.current + ownBumps,
      })),
    });
    await assertDraftUntouched('sales', draft.id);
  }

  /** EI12: BT-3 381, positive amounts and BG-3, checked by the pinned rules. */
  async function assertPartialCreditIsIssued() {
    const service: ValidatorProcess = await startValidator();
    try {
      validator.serviceUrl = service.url;
      const invoice = await issuedOriginal({ structured: true });
      const draft = await creditFor(invoice);
      validator.calls = [];

      await draft.issue().expect(201);

      const { document, xml } = await stagedCreditNote(draft.id);
      const note = await suite.prisma.creditNote.findFirstOrThrow({
        where: { id: draft.id },
      });
      const originalDate = (invoice.snapshot as { date: string }).date;
      expect(validator.calls).toEqual([xml]);
      expect(xml).toContain('<ram:TypeCode>381</ram:TypeCode>');
      expect(xml).toContain(`<ram:ID>${note.credit_number}</ram:ID>`);
      expect(xml).toContain(
        `<ram:IssuerAssignedID>${invoice.invoice_number}</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${originalDate.replaceAll('-', '')}<`,
      );
      expect(xml).toContain(
        '<ram:DuePayableAmount>119.00</ram:DuePayableAmount>',
      );
      expect(xml).not.toMatch(/Amount[^>]*>-/);
      expect(document).toMatchObject({
        invoice_id: null,
        validations: [{ outcome: 'ACCEPT' }],
        dispatches: [{ operation: 'PUBLISH', state: 'PENDING' }],
      });
      expect(note.snapshot).toMatchObject({
        e_invoice: { profile_code: PROFILE },
      });
    } finally {
      service.stop();
    }
  }

  /** EI12: a missing reference stops the credit note before a CN number. */
  async function assertMissingReferenceBlocks() {
    const invoice = await issuedOriginal();
    const draft = await creditFor(invoice);
    await suite.prisma.invoice.update({
      where: { id: invoice.id },
      data: { invoice_number: null },
    });
    const before = await ledger();

    const res = await draft.issue().expect(422);

    expect(res.body.code).toBe('E_INVOICE_FACTS_INCOMPLETE');
    expect(await ledger()).toEqual(before);
  }

  it('AUT-4296: refuses to reverse a structured credit note', async () => {
    const draft = await creditFor(await issuedOriginal());
    await draft.issue().expect(201);
    const url = `/api/credit-notes/${draft.id}/reversal`;
    const state = async () => ({
      note: await suite.prisma.creditNote.findFirstOrThrow({
        where: { id: draft.id },
        select: { status: true, version: true, reversal_number: true },
      }),
      counters: await suite.prisma.creditNoteSequence.findMany({
        where: { tenant_id: suite.tenantId },
        select: { reversal_current: true },
      }),
    });
    const before = await state();

    const offer = await request(http())
      .get(url)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    const res = await send('post', url)
      .send({ expectedVersion: before.note.version })
      .expect(409);

    const code = 'CREDIT_NOTE_REVERSAL_E_INVOICE_UNSUPPORTED';
    expect(offer.body.blockedCode).toBe(code);
    expect(res.body.code).toBe(code);
    expect(await state()).toEqual(before);
  });

  it.each([
    ['a partial credit is issued as 381', assertPartialCreditIsIssued],
    ['a missing reference blocks the number', assertMissingReferenceBlocks],
  ])('EI12: %s', (_name, run) => run(), 180_000);

  // EI03: the preflight runs outside the locks and stale evidence is discarded.
  it.each(preflightScenarios)('EI03: %s', (_name, run) => run(), 180_000);

  it.each(drifts)('EI04: %s, so all rolls back', assertDriftRollsBack);

  describe('collective invoice of counter sales (AUT-4542)', () => {
    interface OrderLine {
      description: string;
      quantity: number;
      unit_price: number;
      line_discount_type?: string;
      line_discount_value?: number;
    }

    /** The three deliveries of case 3: 50.00, 144.00 and 120.00 net. */
    const FILTERS = {
      description: 'Oelfilter',
      quantity: 4,
      unit_price: 12.5,
    };
    const DISCS = {
      description: 'Bremsscheibe',
      quantity: 2,
      unit_price: 80,
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 10,
    };
    const BATTERY = { description: 'Batterie', quantity: 1, unit_price: 120 };

    type Delivered = { orderId: string; partId: string; deliveryId: string };

    let binId: string;

    beforeAll(async () => {
      const { prisma, tenantId } = suite;
      await activateTestSite(suite.basePrisma, testTenant(), siteId);
      binId = await createPickBin(prisma, tenantId, siteId, 'W-4542');
      await suite.basePrisma.tenant.update({
        where: { id: tenantId },
        data: { counter_collective_billing_enabled: true },
        select: { id: true },
      });
    });

    const testTenant = () => ({
      tenantId: suite.tenantId,
      firebaseUid: `e2e-user-${suite.tenantId}`,
      email: `e2e-${suite.tenantId}@example.com`,
      role: 'ADMIN' as const,
    });

    /** A day of last month; the 25th exists in every month. */
    const lastMonth = (day: number) => {
      const now = new Date();
      return new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day),
      );
    };

    /** As the XML writes a day of last month. */
    const xmlDay = (day: number) =>
      calendarDateInTimeZone(lastMonth(day), 'UTC').replaceAll('-', '');

    /** A company that is billed monthly and must get an XRechnung. */
    async function collectiveCustomer() {
      const { prisma, tenantId } = suite;
      const { id } = await seedInvoiceReadyCustomer(prisma, tenantId);
      await prisma.customer.update({
        where: { id },
        data: {
          type: 'COMPANY',
          company_name: 'Muster Taxi GmbH',
          address_country: 'DE',
          address_city: 'Berlin',
          counter_collective_billing: true,
        },
      });
      await requireProfile(id);
      return id;
    }

    /** Hands one stocked part over on that day of last month. */
    async function deliver(
      recipientId: string,
      line: OrderLine,
      day: number,
    ): Promise<Delivered> {
      const { prisma, tenantId } = suite;
      const partId = await createStockedPart({
        tenantPrisma: prisma,
        tenantId,
        ledger: suite.app.get(LedgerService),
        inSession: (fn) => runInTestSession(testTenant(), siteId, fn),
        binId,
        skuPrefix: 'AUT4542',
      });
      const order = await send('post', '/api/sales-orders')
        .send({
          customer_id: recipientId,
          items: [{ ...line, catalog_item_id: partId, tax_rate: 19 }],
        })
        .expect(201);
      const orderId = order.body.id as string;
      await send('patch', `/api/sales-orders/${orderId}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);
      const { body } = await send(
        'post',
        `/api/sales-orders/${orderId}/hand-over`,
      )
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(201);
      const deliveryId = body.id as string;
      await prisma.salesDelivery.update({
        where: { id: deliveryId },
        data: { delivery_date: lastMonth(day) },
        select: { id: true },
      });
      return { orderId, partId, deliveryId };
    }

    async function giveBackOne({ orderId, deliveryId }: Delivered) {
      const line = await suite.prisma.salesDeliveryLine.findFirstOrThrow({
        where: { delivery_id: deliveryId },
        select: { id: true },
      });
      await send('post', `/api/sales-orders/${orderId}/delivery/returns`)
        .set('Idempotency-Key', randomUUID())
        .send({
          delivery_line_id: line.id,
          quantity: 1,
          reason: 'Falsches Teil',
          location_id: binId,
        })
        .expect(201);
    }

    const scopeOf = (recipientId: string) => ({
      recipientCustomerId: recipientId,
      siteId,
      month: calendarDateInTimeZone(lastMonth(10), 'UTC').slice(0, 7),
    });

    /** The only invoice of the preview. */
    async function partOf(recipientId: string) {
      const { body } = await request(http())
        .get('/api/sales/collective-invoices/preview')
        .query(scopeOf(recipientId))
        .set('Authorization', `Bearer ${suite.authToken}`)
        .expect(200);
      expect(body.parts).toHaveLength(1);
      return body.parts[0];
    }

    const issue = (
      recipientId: string,
      fingerprint: string,
      key: string = randomUUID(),
    ) =>
      send('post', '/api/sales/collective-invoices')
        .set('Idempotency-Key', key)
        .send({ ...scopeOf(recipientId), fingerprint });

    async function assertNotBilled(deliveries: Delivered[]) {
      const orders = await suite.prisma.salesOrder.findMany({
        where: { id: { in: deliveries.map((row) => row.orderId) } },
        select: { status: true },
      });
      expect(orders).toEqual(deliveries.map(() => ({ status: 'DELIVERED' })));
    }

    const deliveryNumbers = async (deliveries: Delivered[]) => {
      const rows = await suite.prisma.salesDelivery.findMany({
        where: { id: { in: deliveries.map((row) => row.deliveryId) } },
        select: { id: true, delivery_number: true },
      });
      return deliveries.map(
        ({ deliveryId }) =>
          rows.find((row) => row.id === deliveryId)!.delivery_number,
      );
    };

    async function withPinnedRules(run: () => Promise<void>) {
      const service: ValidatorProcess = await startValidator();
      try {
        validator.serviceUrl = service.url;
        await run();
      } finally {
        service.stop();
      }
    }

    /** The day and the delivery note number of each line. */
    const linesOf = (xml: string) =>
      xml
        .split('<ram:IncludedSupplyChainTradeLineItem>')
        .slice(1)
        .map((line) => ({
          note: /<ram:Content>([^<]*)</.exec(line)?.[1],
          period: [
            ...line
              .split('</ram:IncludedSupplyChainTradeLineItem>')[0]
              .matchAll(/format="102">(\d{8})</g),
          ].map(([, day]) => day),
        }));

    async function assertCaseThreeIsIssued() {
      const recipientId = await collectiveCustomer();
      const deliveries = [
        await deliver(recipientId, FILTERS, 3),
        await deliver(recipientId, DISCS, 10),
        await deliver(recipientId, BATTERY, 25),
      ];
      const part = await partOf(recipientId);
      expect(part).toMatchObject({
        total_net: '314.00',
        total_tax: '59.66',
        total_gross: '373.66',
        problems: [],
      });
      expect(validator.calls).toEqual([]);
      const key = randomUUID();

      const res = await issue(recipientId, part.fingerprint, key).expect(201);

      expect(res.body.total_gross).toBe('373.66');
      const { document, xml } = await stagedDocument(res.body.id as string);
      expect(validator.calls).toEqual([xml]);
      expect(document).toMatchObject({
        validations: [{ outcome: 'ACCEPT', rule_ids: [] }],
        dispatches: [{ operation: 'PUBLISH', state: 'PENDING' }],
      });
      expect(xml).toContain(`<ram:ID>${res.body.invoice_number}</ram:ID>`);
      const numbers = await deliveryNumbers(deliveries);
      expect(linesOf(xml)).toEqual(
        [3, 10, 25].map((day, index) => ({
          note: `Lieferschein ${numbers[index]}`,
          period: [xmlDay(day), xmlDay(day)],
        })),
      );
      const invoice = await suite.prisma.invoice.findFirstOrThrow({
        where: { id: res.body.id },
      });
      expect(invoice.snapshot).toMatchObject({
        schema_version: 3,
        origin: 'COLLECTIVE_COUNTER',
        e_invoice: { profile_code: PROFILE },
      });

      const repeated = await issue(recipientId, part.fingerprint, key).expect(
        201,
      );
      expect(repeated.body).toEqual(res.body);
      expect(validator.calls).toHaveLength(1);
    }

    async function assertReturnedGoodsAreCredited() {
      const recipientId = await collectiveCustomer();
      const deliveries = [
        await deliver(recipientId, FILTERS, 3),
        await deliver(recipientId, DISCS, 10),
      ];
      const [, discs] = deliveries;
      const { fingerprint } = await partOf(recipientId);
      const invoice = await issue(recipientId, fingerprint).expect(201);
      const item = await suite.prisma.invoiceItem.findFirstOrThrow({
        where: { invoice_id: invoice.body.id, catalog_item_id: discs.partId },
        select: { id: true },
      });
      const draft = await send(
        'post',
        `/api/invoices/${invoice.body.id}/credit-notes`,
      )
        .send({
          date: invoice.body.date,
          reason: 'Rueckgabe',
          mode: 'PARTIAL',
          billingError: false,
          lines: [{ originalItemId: item.id, quantity: '1' }],
        })
        .expect(201);
      const id = draft.body.id as string;
      validator.calls = [];

      await send('post', `/api/credit-notes/${id}/finalize`)
        .send({
          expectedVersion: draft.body.version,
          idempotencyKey: `aut4542-${id}`,
        })
        .expect(201);

      const { xml } = await stagedCreditNote(id);
      const [, number] = await deliveryNumbers(deliveries);
      expect(validator.calls).toEqual([xml]);
      expect(xml).toContain('<ram:TypeCode>381</ram:TypeCode>');
      expect(xml).toContain(
        '<ram:DuePayableAmount>85.68</ram:DuePayableAmount>',
      );
      expect(linesOf(xml)).toEqual([
        { note: `Lieferschein ${number}`, period: [xmlDay(10), xmlDay(10)] },
      ]);
      const note = await suite.prisma.creditNote.findFirstOrThrow({
        where: { id },
      });
      expect(note.snapshot).toMatchObject({
        e_invoice: { profile_code: PROFILE },
        deliveries: [{ id: discs.deliveryId, number }],
        items: [{ delivery_id: discs.deliveryId }],
      });
    }

    it.each([
      ['case 3 is issued once per key', assertCaseThreeIsIssued],
      ['returned goods are credited as 381', assertReturnedGoodsAreCredited],
    ])(
      'the pinned rules accept it: %s',
      (_name, run) => withPinnedRules(run),
      180_000,
    );

    it.each([
      {
        missing: 'BT-10',
        ...incomplete,
        problems: [
          {
            code: 'E_INVOICE_FACTS_INCOMPLETE',
            missing_fields: ['buyer_reference'],
          },
        ],
      },
      // The preview never calls the validator, so it cannot know.
      { missing: 'validator bundle', ...unavailable, problems: [] },
    ])(
      'stops before a number without $missing',
      async ({ missing, status, code, problems }) => {
        const recipientId = await collectiveCustomer();
        const deliveries = [
          await deliver(recipientId, FILTERS, 3),
          await deliver(recipientId, DISCS, 10),
        ];
        await takeAway(missing, recipientId);
        const part = await partOf(recipientId);
        expect(part.problems).toEqual(problems);
        const before = await ledger();

        const res = await issue(recipientId, part.fingerprint).expect(status);

        expect(res.body.code).toBe(code);
        expect(await ledger()).toEqual(before);
        await assertNotBilled(deliveries);
      },
    );

    it('refuses the invoice when goods come back during the check', async () => {
      const recipientId = await collectiveCustomer();
      const discs = await deliver(recipientId, DISCS, 10);
      const { fingerprint } = await partOf(recipientId);
      validator.hook = () => giveBackOne(discs);
      const before = await ledger();

      const res = await issue(recipientId, fingerprint).expect(409);

      expect(res.body.code).toBe('COLLECTIVE_PREVIEW_STALE');
      expect(validator.calls).toHaveLength(1);
      expect(await ledger()).toEqual(before);
      await assertNotBilled([discs]);
    });
  });
});
