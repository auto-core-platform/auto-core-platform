import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { buildKaufvertragDocument } from './kaufvertrag-pdf.document.js';
import { freezeKaufvertragSigningFacts } from './kaufvertrag-contract.loader.js';
import { KaufvertragPdfArchiveService } from './kaufvertrag-pdf.archive.service.js';
import { KaufvertragPdfSnapshotService } from './kaufvertrag-pdf.snapshot.service.js';
import { VehicleSaleKaufvertragPdfService } from './kaufvertrag-pdf.service.js';
import {
  buildKaufvertragArchiveIdentity,
  buildKaufvertragArchiveKey,
  KAUFVERTRAG_TEMPLATE_VERSION,
  KAUFVERTRAG_TEMPLATE_VERSION_V1,
} from './kaufvertrag-snapshot.js';

const TENANT_ID = 'tenant-1';
const OTHER_TENANT_ID = 'tenant-2';
const SITE_ID = 'site-1';
const SALE_ID = 'sale-1';
const PDF_BYTES = Buffer.from('%PDF-1.4 kaufvertrag fixture');
const PDF_SHA256 = 'f'.repeat(64);
const WORKER_BASE_URL = 'https://worker.example.test';

const LEGAL_ENTITY = {
  id: 'legal-entity-1',
  tenant_id: TENANT_ID,
  name: 'Demo Autohaus GmbH',
  country_iso: 'AT',
  address_street: 'Musterweg 1',
  address_line2: null,
  address_zip: '1010',
  address_city: 'Wien',
  tax_number: '123/4567',
  vat_id: 'ATU12345678',
  iban: null,
  bic: null,
  bank_name: null,
  email: null,
  phone: null,
  registration_number: 'FN 123456a',
  registration_court: 'Handelsgericht Wien',
  representatives: 'Max Mustermann',
};

function loadedSale(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: SALE_ID,
    tenant_id: TENANT_ID,
    site_id: SITE_ID,
    sale_number: 'VS-2026-0001',
    status: 'DRAFT' as const,
    sale_price: new Prisma.Decimal('18500'),
    contract_concluded_at: new Date('2026-10-02T00:00:00.000Z'),
    handed_over_at: new Date('2026-10-08T00:00:00.000Z'),
    buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: false,
    gewaehrleistung_ends_on: new Date('2028-10-08T00:00:00.000Z'),
    presumption_ends_on: new Date('2027-10-08T00:00:00.000Z'),
    gewaehrleistung_rule_version: 'at-used-vehicle-vgg-2026-10-v2',
    garantie_months: null as number | null,
    garantie_terms: null as string | null,
    vehicle_id: 'vehicle-1',
    customer_id: 'customer-1',
    margin_waived: false,
    tax_case: 'DOMESTIC' as const,
    lines: [],
    known_defects: null as string | null,
    shortening_reason: null as string | null,
    handover_items: null as string | null,
    payment_method_note: null as string | null,
    payment_terms_note: null as string | null,
    oral_promises: null as string | null,
    trade_in_purchase_id: null as string | null,
    reservation_deposit_snapshot: null as Prisma.Decimal | null,
    warranty_excluded: false,
    eu_warranty_notice_shown: false,
    previous_owner_count: null as number | null,
    kaufvertrag_snapshot_sha256: null as string | null,
    kaufvertrag_archive_bucket: null as string | null,
    kaufvertrag_archive_key: null as string | null,
    kaufvertrag_archive_generation: null as string | null,
    kaufvertrag_archive_sha256: null as string | null,
    kaufvertrag_generated_at: null as Date | null,
    vehicle: {
      plate: null as string | null,
      reserved_for_customer_id: null as string | null,
      reservation_deposit: null as Prisma.Decimal | null,
      tax_scheme: 'MARGIN' as const,
      inventory_role: 'USED' as const,
      make: 'Demo',
      model: 'Compact 1.0',
      vin: 'DEMOVIN0000000001',
      hsn: '1234',
      tsn: 'ABC',
      color: 'Grau',
      mileage: 84500,
      first_registration_date: new Date('2020-10-08T00:00:00.000Z'),
    },
    customer: {
      type: 'PRIVATE' as const,
      company_name: null,
      first_name: 'Erika',
      last_name: 'Musterfrau',
      vat_id: null,
      address_street: 'Beispielgasse 2',
      address_zip: '4020',
      address_city: 'Linz',
      address_country: 'AT',
    },
    site: { id: SITE_ID, legal_entity: LEGAL_ENTITY },
    ...overrides,
  };
}

function storedFromUpdate(data: Record<string, unknown>) {
  return {
    kaufvertrag_snapshot_sha256: data.kaufvertrag_snapshot_sha256 as string,
    kaufvertrag_archive_bucket: data.kaufvertrag_archive_bucket as string,
    kaufvertrag_archive_key: data.kaufvertrag_archive_key as string,
    kaufvertrag_archive_generation:
      data.kaufvertrag_archive_generation as string,
    kaufvertrag_archive_sha256: data.kaufvertrag_archive_sha256 as string,
    kaufvertrag_generated_at: data.kaufvertrag_generated_at as Date,
  };
}

function createHarness(sale: unknown, options: { cloudTasks?: boolean } = {}) {
  const emptyLookup = () => ({ findFirst: vi.fn().mockResolvedValue(null) });
  const contractModels = {
    vehiclePurchase: emptyLookup(),
    vehicleDeposit: emptyLookup(),
    vehicleInspectionRecord: emptyLookup(),
  };
  const vehicleSale = {
    findFirst: vi.fn().mockResolvedValue(sale),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = {
    documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = {
    client: {
      vehicleSale,
      ...contractModels,
      tenant: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ default_locale: 'de' as const }),
      },
    },
    $transaction: vi.fn((callback: (txClient: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const renderer = {
    render: vi.fn().mockResolvedValue(PDF_BYTES),
  };
  const storage = {
    publishImmutableObject: vi.fn(
      async (params: {
        key: string;
        customMetadata: Record<string, string>;
      }) => ({
        bucket: 'pdf-archive-bucket',
        key: params.key,
        generation: '101',
        sha256: PDF_SHA256,
        customMetadata: { ...params.customMetadata, pdf_sha256: PDF_SHA256 },
      }),
    ),
    readImmutableObjectByKey: vi.fn(),
    readImmutableObjectGeneration: vi.fn(
      async (params: {
        bucket: string;
        key: string;
        generation: string;
        expectedSha256: string;
        validateMetadata: (metadata: Record<string, string>) => boolean;
      }) => ({
        bucket: params.bucket,
        key: params.key,
        generation: params.generation,
        sha256: params.expectedSha256,
        customMetadata: {},
        body: PDF_BYTES,
      }),
    ),
  };
  const cloudTasks = {
    isEnabled: vi.fn().mockReturnValue(options.cloudTasks ?? false),
    enqueuePdfGeneration: vi.fn().mockResolvedValue({ taskId: 'task-1' }),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
  };
  const siteContext = {
    listAuthorizedSiteIds: vi.fn().mockResolvedValue([SITE_ID]),
  };
  const effectiveCapabilities = {
    resolve: vi.fn().mockResolvedValue({
      kaufvertragAt: true,
      nova: true,
      pickerl57a: true,
      willhabenExport: true,
    }),
  };

  const service = new VehicleSaleKaufvertragPdfService(
    new KaufvertragPdfSnapshotService(prisma as never),
    new KaufvertragPdfArchiveService(
      prisma as never,
      renderer as never,
      storage as never,
      undefined,
    ),
    cloudTasks as never,
    tenantContext as never,
    siteContext as never,
    effectiveCapabilities as never,
  );

  return {
    service,
    prisma,
    vehicleSale,
    contractModels,
    renderer,
    storage,
    cloudTasks,
    tenantContext,
    siteContext,
    effectiveCapabilities,
  };
}

describe('VehicleSaleKaufvertragPdfService', () => {
  const originalBucket = process.env.INVOICE_PDF_BUCKET;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.INVOICE_PDF_BUCKET = 'pdf-archive-bucket';
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    if (originalBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = originalBucket;
    process.env.NODE_ENV = originalNodeEnv;
  });

  describe('request guards', () => {
    it('refuses a negotiated one-year period the vehicle cannot support, before dispatch or archive writes', async () => {
      const harness = createHarness(
        loadedSale({
          gewaehrleistung_shortened_negotiated: true,
          vehicle: {
            ...loadedSale().vehicle,
            first_registration_date: new Date('2026-06-01T00:00:00.000Z'),
          },
        }),
      );

      await expect(
        harness.service.requestGeneration(SALE_ID, {
          targetBaseUrl: WORKER_BASE_URL,
        }),
      ).rejects.toMatchObject({
        response: { code: 'GEWAEHRLEISTUNG_SHORTENING_VEHICLE_TOO_NEW' },
      });
      expect(harness.cloudTasks.enqueuePdfGeneration).not.toHaveBeenCalled();
      expect(harness.renderer.render).not.toHaveBeenCalled();
      expect(harness.storage.publishImmutableObject).not.toHaveBeenCalled();
      expect(harness.vehicleSale.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a cancelled sale', async () => {
      const harness = createHarness(loadedSale({ status: 'CANCELLED' }));

      await expect(
        harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      await expect(
        harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
      ).rejects.toMatchObject({
        response: { code: 'KAUFVERTRAG_SALE_CANCELLED' },
      });
    });

    it('refuses a sale without a site and therefore without a seller', async () => {
      const harness = createHarness(loadedSale({ site: null }));

      await expect(
        harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
      ).rejects.toMatchObject({
        response: { code: 'KAUFVERTRAG_SITE_REQUIRED' },
      });
    });

    it('refuses a stored Gewährleistung snapshot that no longer matches the sale facts', async () => {
      const harness = createHarness(
        loadedSale({
          gewaehrleistung_ends_on: new Date('2028-10-07T00:00:00.000Z'),
        }),
      );

      await expect(
        harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
      ).rejects.toMatchObject({
        response: { code: 'KAUFVERTRAG_GEWAEHRLEISTUNG_SNAPSHOT_STALE' },
      });
    });

    it('scopes the request-path lookup to the tenant and the authorized sites', async () => {
      const harness = createHarness(loadedSale());

      await harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });

      expect(harness.vehicleSale.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: SALE_ID,
            tenant_id: TENANT_ID,
            site_id: { in: [SITE_ID] },
            vehicle: {
              is: { tenant_id: TENANT_ID, site_id: { in: [SITE_ID] } },
            },
          }),
        }),
      );
    });

    it('reports a sale outside the caller scope as not found', async () => {
      const harness = createHarness(null);

      await expect(
        harness.service.requestGeneration('other-sale', { targetBaseUrl: '' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('generation and archive', () => {
    it('generates inline when Cloud Tasks is not configured and persists the archive pointer for the tenant', async () => {
      const harness = createHarness(loadedSale());

      const outcome = await harness.service.requestGeneration(SALE_ID, {
        targetBaseUrl: '',
      });

      expect(outcome).toMatchObject({
        mode: 'generated',
        saleId: SALE_ID,
        bucket: 'pdf-archive-bucket',
      });
      const expectedIdentity = buildKaufvertragArchiveIdentity({
        tenantId: TENANT_ID,
        saleId: SALE_ID,
        snapshotSha256:
          harness.vehicleSale.updateMany.mock.calls[0][0].data
            .kaufvertrag_snapshot_sha256,
      });
      expect(harness.storage.publishImmutableObject).toHaveBeenCalledWith(
        expect.objectContaining({
          key: expect.stringMatching(
            new RegExp(
              `^vehicle-sale-kaufvertrag-archives/${TENANT_ID}/${SALE_ID}/[a-f0-9]{64}/${KAUFVERTRAG_TEMPLATE_VERSION}\\.pdf$`,
            ),
          ),
          body: PDF_BYTES,
          contentType: 'application/pdf',
          customMetadata: expectedIdentity,
        }),
      );
      expect(harness.vehicleSale.updateMany).toHaveBeenCalledWith({
        where: { id: SALE_ID, tenant_id: TENANT_ID },
        data: expect.objectContaining({
          kaufvertrag_archive_bucket: 'pdf-archive-bucket',
          kaufvertrag_archive_generation: '101',
          kaufvertrag_archive_sha256: PDF_SHA256,
          kaufvertrag_generation_error: null,
        }),
      });
    });

    it('returns the cached archive without rendering when the snapshot is unchanged', async () => {
      const first = createHarness(loadedSale());
      await first.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });
      const stored = storedFromUpdate(
        first.vehicleSale.updateMany.mock.calls[0][0].data,
      );

      const second = createHarness(loadedSale(stored));
      const outcome = await second.service.requestGeneration(SALE_ID, {
        targetBaseUrl: '',
      });

      expect(outcome).toMatchObject({
        mode: 'cached',
        bucket: 'pdf-archive-bucket',
        key: stored.kaufvertrag_archive_key,
      });
      expect(second.renderer.render).not.toHaveBeenCalled();
      expect(second.cloudTasks.enqueuePdfGeneration).not.toHaveBeenCalled();
    });

    it('creates a new archive when the sale facts change after the last archive', async () => {
      const first = createHarness(loadedSale());
      await first.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });
      const stored = storedFromUpdate(
        first.vehicleSale.updateMany.mock.calls[0][0].data,
      );

      const changed = createHarness(
        loadedSale({
          ...stored,
          garantie_months: 12,
          garantie_terms: 'Motorschaden ausgenommen',
        }),
      );
      const outcome = await changed.service.requestGeneration(SALE_ID, {
        targetBaseUrl: '',
      });

      expect(outcome.mode).toBe('generated');
      expect(outcome).toMatchObject({ key: expect.any(String) });
      expect(outcome.key).not.toBe(stored.kaufvertrag_archive_key);
    });

    it('enqueues the worker task when Cloud Tasks is configured', async () => {
      const harness = createHarness(loadedSale(), { cloudTasks: true });

      const outcome = await harness.service.requestGeneration(SALE_ID, {
        targetBaseUrl: WORKER_BASE_URL,
      });

      expect(outcome).toMatchObject({ mode: 'enqueued', taskId: 'task-1' });
      expect(harness.cloudTasks.enqueuePdfGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'vehicle-sale-kaufvertrag',
          resourceId: SALE_ID,
          tenantId: TENANT_ID,
          targetBaseUrl: WORKER_BASE_URL,
        }),
      );
      expect(harness.renderer.render).not.toHaveBeenCalled();
    });

    it('worker generation reads only by tenant so a signed task can finish after the request', async () => {
      const harness = createHarness(loadedSale());

      await harness.service.generateNow(SALE_ID);

      expect(harness.vehicleSale.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: SALE_ID, tenant_id: TENANT_ID },
        }),
      );
    });

    it('refuses generateNow when kaufvertragAt is off on session, before loading the sale', async () => {
      const harness = createHarness(loadedSale());
      harness.effectiveCapabilities.resolve.mockResolvedValue({
        kaufvertragAt: false,
        nova: false,
        pickerl57a: false,
        willhabenExport: false,
      });

      await expect(harness.service.generateNow(SALE_ID)).rejects.toMatchObject({
        response: { code: 'CAPABILITY_UNAVAILABLE' },
      });
      expect(harness.vehicleSale.findFirst).not.toHaveBeenCalled();
    });

    it('adopts the existing object when create-only publication loses, after verifying its identity', async () => {
      const harness = createHarness(loadedSale());
      harness.storage.publishImmutableObject.mockRejectedValueOnce(
        Object.assign(new Error('precondition failed'), { code: 412 }),
      );
      harness.storage.readImmutableObjectByKey.mockImplementation(
        async (params: { key: string }) => ({
          bucket: 'pdf-archive-bucket',
          key: params.key,
          generation: '55',
          sha256: PDF_SHA256,
          customMetadata: {},
          body: PDF_BYTES,
        }),
      );

      const outcome = await harness.service.generateNow(SALE_ID);

      expect(outcome.generatedAt).toBeInstanceOf(Date);
      expect(harness.storage.readImmutableObjectByKey).toHaveBeenCalledTimes(1);
      const { validateMetadata } =
        harness.storage.readImmutableObjectByKey.mock.calls[0][0];
      const identity =
        harness.storage.publishImmutableObject.mock.calls[0][0].customMetadata;
      expect(validateMetadata(identity)).toBe(true);
      expect(
        validateMetadata({ ...identity, tenant_id: OTHER_TENANT_ID }),
      ).toBe(false);
      expect(validateMetadata({ ...identity, vehicle_sale_id: 'sale-2' })).toBe(
        false,
      );
      expect(harness.vehicleSale.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            kaufvertrag_archive_generation: '55',
          }),
        }),
      );
    });

    it('records the generation error for the poll and rethrows when rendering fails', async () => {
      const harness = createHarness(loadedSale());
      harness.renderer.render.mockRejectedValueOnce(
        new Error('Render timeout'),
      );

      await expect(harness.service.generateNow(SALE_ID)).rejects.toThrow(
        'Render timeout',
      );
      expect(harness.vehicleSale.updateMany).toHaveBeenCalledWith({
        where: { id: SALE_ID, tenant_id: TENANT_ID },
        data: { kaufvertrag_generation_error: 'Render timeout' },
      });
      expect(harness.storage.publishImmutableObject).not.toHaveBeenCalled();
    });

    it('renders the B2B variant without computed end dates', async () => {
      const harness = createHarness(
        loadedSale({
          buyer_is_consumer: false,
          gewaehrleistung_ends_on: null,
          presumption_ends_on: null,
          customer: {
            ...loadedSale().customer,
            type: 'COMPANY',
            company_name: 'Beispiel GmbH',
          },
        }),
      );

      await harness.service.generateNow(SALE_ID);

      const snapshot = harness.renderer.render.mock.calls[0][0];
      expect(snapshot.warranty).toMatchObject({
        regime: 'B2B_PER_CONTRACT',
        base_ends_on: null,
        presumption_ends_on: null,
      });
    });
  });

  describe('trade-in, deposit and sticker (AUT-3587)', () => {
    it('puts the trade-in, the deposit, the sticker and the amount due into the snapshot', async () => {
      const harness = createHarness(
        loadedSale({
          trade_in_purchase_id: 'purchase-1',
          vehicle: {
            ...loadedSale().vehicle,
            plate: 'W-DEMO2',
            reserved_for_customer_id: 'customer-1',
            reservation_deposit: new Prisma.Decimal('500'),
          },
        }),
      );
      const { vehiclePurchase, vehicleDeposit, vehicleInspectionRecord } =
        harness.contractModels;
      vehiclePurchase.findFirst.mockResolvedValue({
        make: 'Demo',
        model: 'Alt 1.2',
        vin: 'DEMOVIN0000000009',
        plate: 'W-DEMO1',
        mileage: 150000,
        purchase_price: new Prisma.Decimal('4000'),
        loan_open: false,
        loan_bank: null,
        loan_amount: null,
        known_accidents: null,
        known_defects: null,
      });
      vehicleDeposit.findFirst.mockResolvedValue({
        received_on: new Date('2026-09-20T00:00:00.000Z'),
      });
      vehicleInspectionRecord.findFirst.mockResolvedValue({
        plaketten_valid_until_year: 2027,
        plaketten_valid_until_month: 5,
      });

      await harness.service.generateNow(SALE_ID);

      expect(harness.renderer.render.mock.calls[0][0].contract).toMatchObject({
        country: 'AT',
        plate: 'W-DEMO2',
        pickerl_valid_until: '2027-05',
        trade_in: { vin: 'DEMOVIN0000000009', value: '4000.00' },
        deposit: { amount: '500.00', paid_on: '2026-09-20' },
        amount_due: '14000.00',
        vat: null,
      });
      expect(vehiclePurchase.findFirst).toHaveBeenCalledWith({
        where: { id: 'purchase-1', tenant_id: TENANT_ID, site_id: SITE_ID },
        include: { loan: { select: { bank: true, amount: true } } },
      });
    });

    it.each([
      [
        'below the value',
        '1200',
        { bank_part: '1200.00', owed_extra: null },
        '15700.00',
      ],
      [
        'above the value',
        '4500',
        { bank_part: '4000.00', owed_extra: '500.00' },
        '18500.00',
      ],
      ['not yet named', null, { bank_part: null, owed_extra: null }, null],
    ])(
      'splits the trade-in credit like the invoice for a loan %s',
      async (_label, amount, payoff, amountDue) => {
        const harness = createHarness(
          loadedSale({ trade_in_purchase_id: 'purchase-1' }),
        );
        harness.contractModels.vehiclePurchase.findFirst.mockResolvedValue({
          make: 'Demo',
          model: 'Alt 1.2',
          vin: 'DEMOVIN0000000009',
          plate: null,
          mileage: 150000,
          purchase_price: new Prisma.Decimal('4000'),
          loan_open: false,
          loan_bank: null,
          loan_amount: null,
          known_accidents: null,
          known_defects: null,
          loan: {
            bank: 'Demo Bank',
            amount: amount ? new Prisma.Decimal(amount) : null,
          },
        });

        await harness.service.generateNow(SALE_ID);

        const { contract } = harness.renderer.render.mock.calls[0][0];
        expect(contract.amount_due).toBe(amountDue);
        expect(contract.trade_in).toMatchObject({
          loan_open: true,
          loan_bank: 'Demo Bank',
          payoff,
        });
      },
    );

    it('leaves trade-in, deposit and sticker empty when the sale has none', async () => {
      const harness = createHarness(loadedSale());

      await harness.service.generateNow(SALE_ID);

      expect(harness.renderer.render.mock.calls[0][0].contract).toMatchObject({
        pickerl_valid_until: null,
        trade_in: null,
        deposit: null,
        amount_due: '18500.00',
      });
      expect(
        harness.contractModels.vehiclePurchase.findFirst,
      ).not.toHaveBeenCalled();
    });
  });

  describe('contracts archived with the previous template', () => {
    const SNAPSHOT_SHA256 = 'a'.repeat(64);
    const stored = () => ({
      status: 'INVOICED' as const,
      kaufvertrag_snapshot_sha256: SNAPSHOT_SHA256,
      kaufvertrag_archive_bucket: 'pdf-archive-bucket',
      kaufvertrag_archive_key: buildKaufvertragArchiveKey({
        tenantId: TENANT_ID,
        saleId: SALE_ID,
        snapshotSha256: SNAPSHOT_SHA256,
        templateVersion: KAUFVERTRAG_TEMPLATE_VERSION_V1,
      }),
      kaufvertrag_archive_generation: '7',
      kaufvertrag_archive_sha256: PDF_SHA256,
      kaufvertrag_generated_at: new Date('2026-10-09T08:00:00.000Z'),
      kaufvertrag_snapshot: {
        sale: {
          sale_price_eur: '18500.00',
          contract_concluded_at: '2026-10-02',
        },
        vehicle: { vin: 'DEMOVIN0000000001' },
        buyer: {
          type: 'PRIVATE',
          company_name: null,
          first_name: 'Erika',
          last_name: 'Musterfrau',
        },
      },
    });

    it.each([
      ['nothing changed', {}],
      [
        'a later check-in raised the mileage',
        { vehicle: { ...loadedSale().vehicle, mileage: 91000 } },
      ],
      [
        'the buyer moved',
        {
          customer: { ...loadedSale().customer, address_street: 'Neuweg 9' },
        },
      ],
      ['the sale was reversed', { status: 'REVERSED' as const }],
    ])(
      'serves the stored v1 object of a signed sale when %s',
      async (_label, changes) => {
        const harness = createHarness(loadedSale({ ...stored(), ...changes }));

        for (const run of [
          harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
          harness.service.generateNow(SALE_ID),
        ]) {
          await expect(run).resolves.toMatchObject({
            key: stored().kaufvertrag_archive_key,
          });
        }
        await harness.service.getPdf(SALE_ID);

        expect(harness.renderer.render).not.toHaveBeenCalled();
        expect(
          harness.storage.readImmutableObjectGeneration,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            key: stored().kaufvertrag_archive_key,
            generation: '7',
          }),
        );
      },
    );

    it.each([
      ['the price', { sale_price: new Prisma.Decimal('17900') }],
      [
        'the buyer',
        { customer: { ...loadedSale().customer, last_name: 'Beispiel' } },
      ],
    ])(
      'writes a new contract when %s changed after the v1 PDF and before the invoice',
      async (_label, changes) => {
        const harness = createHarness(loadedSale({ ...stored(), ...changes }));

        await expect(harness.service.getPdf(SALE_ID)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });

        expect(harness.renderer.render.mock.calls[0][0].template_version).toBe(
          KAUFVERTRAG_TEMPLATE_VERSION,
        );
      },
    );

    it('writes the new template for a draft', async () => {
      const harness = createHarness(
        loadedSale({ ...stored(), status: 'DRAFT' as const }),
      );

      await harness.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });

      expect(harness.renderer.render.mock.calls[0][0].template_version).toBe(
        KAUFVERTRAG_TEMPLATE_VERSION,
      );
    });
  });

  describe('a signed contract after the invoice', () => {
    const tradeInRow = (price: string) => ({
      make: 'Demo',
      model: 'Alt 1.2',
      vin: 'DEMOVIN0000000009',
      plate: null,
      mileage: 150000,
      purchase_price: new Prisma.Decimal(price),
      loan_open: false,
      loan_bank: null,
      loan_amount: null,
      known_accidents: null,
      known_defects: null,
    });

    it('stays the archived one after the trade-in is revalued and the car changes', async () => {
      const draft = loadedSale({ trade_in_purchase_id: 'purchase-1' });
      const signing = createHarness(draft);
      signing.contractModels.vehiclePurchase.findFirst.mockResolvedValue(
        tradeInRow('4000'),
      );
      await signing.service.generateNow(SALE_ID);
      const archived = signing.vehicleSale.updateMany.mock.calls.at(-1)![0];
      const facts = await freezeKaufvertragSigningFacts(
        signing.prisma.client as never,
        TENANT_ID,
        draft as never,
      );

      const later = createHarness(
        loadedSale({
          ...storedFromUpdate(archived.data),
          status: 'INVOICED' as const,
          trade_in_purchase_id: null,
          kaufvertrag_signing_facts: facts,
          vehicle: {
            ...loadedSale().vehicle,
            plate: 'W-DEMO7',
            mileage: 91000,
            inventory_role: 'CUSTOMER',
          },
        }),
      );
      later.contractModels.vehiclePurchase.findFirst.mockResolvedValue(
        tradeInRow('2500'),
      );

      await expect(
        later.service.requestGeneration(SALE_ID, { targetBaseUrl: '' }),
      ).resolves.toMatchObject({ mode: 'cached' });
      await expect(later.service.getPdf(SALE_ID)).resolves.toBeDefined();
      expect(later.renderer.render).not.toHaveBeenCalled();
    });

    it('takes the tax treatment and figures from the invoice', async () => {
      const harness = createHarness(
        loadedSale({
          status: 'INVOICED' as const,
          invoice: {
            tax_mode: 'STANDARD',
            total_net: new Prisma.Decimal('15416.67'),
            total_tax: new Prisma.Decimal('3083.33'),
            total_gross: new Prisma.Decimal('18500'),
            tax_case: 'DOMESTIC',
          },
        }),
      );

      await harness.service.generateNow(SALE_ID);

      expect(harness.renderer.render.mock.calls[0][0].contract.vat).toEqual({
        rate: '20',
        net: '15416.67',
        tax: '3083.33',
      });
    });

    it.each([
      ['the branch', 'Graz', 'Graz'],
      ['the company when the branch has none', null, 'Wien'],
    ])(
      'names the city of %s as handover place',
      async (_label, city, shown) => {
        const harness = createHarness(
          loadedSale({
            site: {
              id: SITE_ID,
              address_city: city,
              legal_entity: LEGAL_ENTITY,
            },
          }),
        );

        await harness.service.generateNow(SALE_ID);

        expect(
          harness.renderer.render.mock.calls[0][0].contract.handover_city,
        ).toBe(shown);
      },
    );
  });

  describe('contract content', () => {
    /** Every printed string of the blocks in order. */
    const blockText = (value: unknown): string => {
      if (typeof value === 'string') return value;
      if (Array.isArray(value)) return value.map(blockText).join(' ');
      if (!value || typeof value !== 'object') return '';
      return Object.entries(value)
        .filter(([key]) => key !== 'type' && key !== 'style')
        .map(([, child]) => blockText(child))
        .join(' ');
    };

    const PARTIES =
      'Kaufvertrag über ein gebrauchtes Kraftfahrzeug Vertragsnummer VS-2026-0001 · Vertragsdatum 02.10.2026 · Übergabe 08.10.2026 Verkäufer Demo Autohaus GmbH Musterweg 1 1010 Wien UID: ATU12345678 Steuernummer: 123/4567 Firmenbuchnummer: FN 123456a Firmenbuchgericht: Handelsgericht Wien Vertreten durch: Max Mustermann Käufer';
    const VEHICLE =
      '1. Fahrzeug Marke / Modell Demo Compact 1.0 Fahrgestellnummer (FIN) DEMOVIN0000000001 Erstzulassung 08.10.2020 Kilometerstand laut Anzeige 84.500 km Farbe Grau Anzahl Vorbesitzer nicht bekannt Pickerl gültig bis – Unterlagen und Schlüssel – 2. Preis und Zahlung Kaufpreis (brutto) 18.500,00 € Restbetrag 18.500,00 € Zahlungsart ____________________ Differenzbesteuerung gemäß § 24 UStG 1994 (Gebrauchtgegenstände). Die Umsatzsteuer wird nicht gesondert ausgewiesen. Der Restbetrag ist zahlbar bei Übergabe, außer hier steht etwas anderes: ____________________ 3. Übergabe und Eigentum Übergabe am 08.10.2026 in Wien. Das Fahrzeug bleibt bis zur vollständigen Zahlung Eigentum des Verkäufers. 4. Bekannte Mängel und Abweichungen Das Fahrzeug weicht in diesen Punkten von dem ab, was man bei einem vergleichbaren Fahrzeug erwarten kann: keine bekannt';
    const OTHER =
      'Sonstiges Mündliche Zusagen, die dem Käufer wichtig sind: ____________________ Es gilt österreichisches Recht. Zwingende Rechte des Käufers bleiben unberührt. Datenschutz: ____________________ Ort, Datum: ____________________ Verkäufer Käufer';
    const CONSUMER_TEXT = `${PARTIES} Erika Musterfrau Beispielgasse 2 4020 Linz Verbraucher ${VEHICLE} 5. Gewährleistung Es gilt die gesetzliche Gewährleistung. Die Basisfrist beträgt zwei Jahre ab Übergabe, Basisfrist bis 08.10.2028. Zeigt sich ein Mangel innerhalb eines Jahres ab Übergabe, wird vermutet, dass er schon bei der Übergabe vorhanden war, außer das passt nicht zur Art des Fahrzeugs oder des Mangels. Wird ein Mangel verbessert, verlängert sich die Frist einmal um ein Jahr. 6. Freiwillige Garantie Zusätzlich und freiwillig: Garantiegeber Demo Autohaus GmbH, Dauer: 12 Monate ab Übergabe. Motor und Getriebe Die gesetzliche Gewährleistung wird dadurch nicht eingeschränkt. 7. ${OTHER}`;
    const B2B_TEXT = `${PARTIES} Beispiel GmbH Beispielgasse 2 4020 Linz Unternehmer ${VEHICLE} 5. Gewährleistung Es gilt die gesetzliche Gewährleistung. 6. ${OTHER}`;

    it.each([
      [
        'a consumer sale with a voluntary Garantie',
        { garantie_months: 12, garantie_terms: ' Motor und Getriebe ' },
        CONSUMER_TEXT,
      ],
      [
        'a B2B sale per contract',
        {
          buyer_is_consumer: false,
          gewaehrleistung_ends_on: null,
          presumption_ends_on: null,
          customer: {
            ...loadedSale().customer,
            type: 'COMPANY' as const,
            company_name: 'Beispiel GmbH',
          },
        },
        B2B_TEXT,
      ],
    ])(
      'renders the same contract text for %s',
      async (_label, overrides, expectedText) => {
        const harness = createHarness(loadedSale(overrides));

        await harness.service.generateNow(SALE_ID);

        const snapshot = harness.renderer.render.mock.calls[0][0];
        const { blocks } = buildKaufvertragDocument(
          TENANT_ID,
          snapshot,
          undefined,
          'DRAFT',
        ).snapshot;
        expect(blockText(blocks).replace(/\s+/g, ' ').trim()).toBe(
          expectedText,
        );
      },
    );
  });

  describe('download', () => {
    it('reports the PDF as not generated until an archive pointer exists', async () => {
      const harness = createHarness(loadedSale());

      await expect(harness.service.getPdf(SALE_ID)).rejects.toMatchObject({
        message: 'Kaufvertrag PDF is not generated yet',
      });
      await expect(harness.service.getPdf(SALE_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('streams the exact archived generation with an identity check built from the stored snapshot', async () => {
      const first = createHarness(loadedSale());
      await first.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });
      const stored = storedFromUpdate(
        first.vehicleSale.updateMany.mock.calls[0][0].data,
      );

      const harness = createHarness(loadedSale(stored));
      const result = await harness.service.getPdf(SALE_ID);

      expect(result).toMatchObject({
        filename: 'kaufvertrag-VS_2026_0001.pdf',
        contentType: 'application/pdf',
        contentLength: PDF_BYTES.length,
      });
      expect(
        harness.storage.readImmutableObjectGeneration,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          bucket: 'pdf-archive-bucket',
          key: stored.kaufvertrag_archive_key,
          generation: stored.kaufvertrag_archive_generation,
          expectedSha256: stored.kaufvertrag_archive_sha256,
        }),
      );
      const { validateMetadata } =
        harness.storage.readImmutableObjectGeneration.mock.calls[0][0];
      const identity = buildKaufvertragArchiveIdentity({
        tenantId: TENANT_ID,
        saleId: SALE_ID,
        snapshotSha256: stored.kaufvertrag_snapshot_sha256,
      });
      expect(validateMetadata(identity)).toBe(true);
      expect(
        validateMetadata({ ...identity, tenant_id: OTHER_TENANT_ID }),
      ).toBe(false);
      expect(
        buildKaufvertragArchiveKey({
          tenantId: TENANT_ID,
          saleId: SALE_ID,
          snapshotSha256: stored.kaufvertrag_snapshot_sha256,
        }),
      ).toBe(stored.kaufvertrag_archive_key);
    });

    it('does not serve an earlier archive once the sale facts change', async () => {
      const first = createHarness(loadedSale());
      await first.service.requestGeneration(SALE_ID, { targetBaseUrl: '' });
      const stored = storedFromUpdate(
        first.vehicleSale.updateMany.mock.calls[0][0].data,
      );

      // The archive pointer is unchanged, but a Garantie was added after the archive was written.
      const harness = createHarness(
        loadedSale({
          ...stored,
          garantie_months: 12,
          garantie_terms: 'Motorschaden ausgenommen',
        }),
      );

      await expect(harness.service.getPdf(SALE_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(
        harness.storage.readImmutableObjectGeneration,
      ).not.toHaveBeenCalled();
    });

    it('scopes the download lookup to the tenant and the authorized sites', async () => {
      const harness = createHarness(loadedSale());
      await expect(harness.service.getPdf(SALE_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect(harness.vehicleSale.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: { in: [SITE_ID] },
          }),
        }),
      );
    });
  });
});
