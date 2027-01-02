import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CustomerType,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import { ServiceUnavailableException } from '@nestjs/common';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../finance/accounting-profile/accounting-profile.types.js';
import type { SiteContextService } from '../site/site-context.service.js';
import { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import {
  addCalendarDays,
  calendarDateInTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { customerRow } from './invoice-fixtures.spec.support.js';
import { asMember } from '../finance/closing-permission.spec.support.js';

describe('InvoiceSnapshotCommitService', () => {
  const originalWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;
  const siteContext = {
    listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
  } as unknown as SiteContextService;

  const seller = {
    id: 'le-1',
    tenant_id: 'tenant-1',
    name: 'E2E GmbH',
    country_iso: 'AT' as const,
    is_active: true,
    address_street: 'Hauptstraße 1',
    address_line2: null,
    address_zip: '1010',
    address_city: 'Wien',
    tax_number: null,
    vat_id: 'ATU12345678',
    iban: null,
    bic: null,
    bank_name: null,
    email: null,
    phone: null,
    registration_number: null,
    registration_court: null,
    representatives: null,
    payment_terms_days: 14,
    payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const customer = customerRow({
    id: 'customer-1',
    tenant_id: 'tenant-1',
    type: CustomerType.PRIVATE,
    company_name: null,
    first_name: 'Max',
    last_name: 'Mustermann',
    email: 'max@example.com',
    phone: null,
    vat_id: null,
    address_street: 'Kundenstraße 2',
    address_zip: '1020',
    address_city: 'Wien',
    address_country: 'AT',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const tx = {
    $queryRaw: vi.fn(),
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' as const }),
    },
    workshopOrder: { findFirst: vi.fn() },
    site: { findFirst: vi.fn() },
    legalEntity: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    legalEntityAccountingProfile: { findFirst: vi.fn() },
    documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
    documentBrandAsset: { findFirst: vi.fn() },
    invoiceBrandAssetReference: { create: vi.fn() },
    catalogItem: { findMany: vi.fn() },
    customFieldDefinition: { findMany: vi.fn().mockResolvedValue([]) },
    financeSettings: {
      findFirst: vi.fn().mockResolvedValue({ lock_date: null }),
    },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue({ lock_date: null }),
    },
  };

  let service: InvoiceSnapshotCommitService;

  beforeEach(() => {
    service = new InvoiceSnapshotCommitService(siteContext);
    vi.clearAllMocks();
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    vi
      .mocked(siteContext.listAuthorizedSiteIds)
      .mockResolvedValue(['site-1']);
    tx.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
    tx.workshopOrder.findFirst.mockResolvedValue({ site_id: 'site-1' });
    tx.documentBrandProfile.findFirst.mockResolvedValue(null);
    tx.documentBrandAsset.findFirst.mockResolvedValue(null);
    tx.site.findFirst.mockResolvedValue({
      id: 'site-1',
      legal_entity_id: 'le-1',
    });
    tx.legalEntity.findFirst.mockResolvedValue(seller);
    tx.legalEntityAccountingProfile.findFirst.mockResolvedValue({
      tenant_id: 'tenant-1',
      legal_entity_id: 'le-1',
      profile_code: 'ACP-DATEV-DE-EUR-1',
      format_version: 'EXTF-700-Buchungsstapel-13',
      advisor_number: '12345',
      client_number: '1',
      account_length: 4,
      default_debtor_account: '1000',
      mapping_rules: [
        {
          sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
          sourceCategoryLabel: 'Labor / workshop services',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          revenueAccount: '8500',
          taxTreatment: 'automatic',
        },
        {
          sourceCategoryKey: 'revenue_group:5',
          sourceCategoryLabel: 'Parts 20%',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          revenueAccount: '8400',
          taxTreatment: 'automatic',
        },
      ],
    });
    tx.catalogItem.findMany.mockResolvedValue([
      {
        id: 'part-1',
        revenue_group_id: 5,
        revenue_group: { id: 5, name: 'Parts 20%' },
      },
    ]);
  });

  afterAll(() => {
    if (originalWriterFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = originalWriterFlag;
    }
  });

  describe('AUT-644: a German invoice with an exchange part under a tax case', () => {
    const rule = (sourceCategoryKey: string, taxRate: string) => ({
      sourceCategoryKey,
      sourceCategoryLabel: sourceCategoryKey,
      taxMode: 'STANDARD',
      taxRate,
      revenueAccount: '8000',
      taxTreatment: 'automatic',
    });
    const item = (
      id: string,
      lineKind: string,
      unitPrice: number,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      description: id,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(unitPrice),
      line_total: new Prisma.Decimal(unitPrice),
      tax_rate: new Prisma.Decimal(19),
      tax_reason: null,
      gross_unit_price: null,
      line_discount_type: null,
      line_discount_value: null,
      line_discount_gross: null,
      revenue_group_name: null,
      line_kind: lineKind,
      linked_line_id: null,
      sales_order_item_id: null,
      core_value_net: null,
      ...extra,
    });
    const altteilText =
      'zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR 50,00';
    const writes = {
      invoice: { updateMany: vi.fn() },
      invoiceItem: { updateMany: vi.fn(), deleteMany: vi.fn() },
      workshopTaskLineItem: {
        count: vi.fn().mockResolvedValue(1),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const prepare = (taxCase: 'DOMESTIC' | 'REVERSE_CHARGE') => {
      tx.legalEntity.findFirst.mockResolvedValue({
        ...seller,
        country_iso: 'DE',
        vat_id: 'DE123456789',
      });
      tx.legalEntityAccountingProfile.findFirst.mockResolvedValue({
        profile_code: 'ACP-DATEV-DE-EUR-1',
        default_debtor_account: '10000',
        mapping_rules: [
          rule(FIXED_SOURCE_CATEGORY_KEYS.LABOR, '19.00'),
          rule(FIXED_SOURCE_CATEGORY_KEYS.CORE_CHARGE, '19.00'),
          rule(FIXED_SOURCE_CATEGORY_KEYS.CORE_REFUND, '19.00'),
          rule(FIXED_SOURCE_CATEGORY_KEYS.ALTTEIL_VAT, '19.00'),
          rule('tax_case:REVERSE_CHARGE', '0.00'),
        ],
      });
      return service.prepareV2Snapshot({
        tx: { ...tx, ...writes } as never,
        tenantId: 'tenant-1',
        invoice: draftInvoice({
          tax_case: taxCase,
          tax_case_evidence: {
            viesVatId: 'ATU87654321',
            viesMissingConfirmed: true,
            proofPresent: true,
          },
          customer: {
            ...customer,
            type: CustomerType.COMPANY,
            company_name: 'ACME GmbH',
            vat_id: 'ATU87654321',
          },
          items: [
            item('part', 'PART_EXCHANGE', 400),
            item('deposit', 'CORE_CHARGE', 50, { linked_line_id: 'part' }),
            item('altteil', 'ALTTEIL_VAT', 0, {
              description: altteilText,
              linked_line_id: 'part',
              core_value_net: new Prisma.Decimal(50),
            }),
          ] as never,
        }),
        invoiceNumber: 'RE-1',
      });
    };

    it('WHEN it is tax-free THEN no Altteil line or text is previewed or issued', async () => {
      const prepared = await prepare('REVERSE_CHARGE');

      expect(prepared.snapshot.items.map((line) => line.id)).toEqual([
        'part',
        'deposit',
      ]);
      expect(JSON.stringify(prepared.snapshot)).not.toContain('Altteils');
      expect(prepared.snapshot.total_tax).toBe('0.00');
      expect(prepared.snapshot.total_gross).toBe('450.00');
      // The deposit needs no core_refund row: its refund follows the charge.
      expect(prepared.snapshot.items[1]).not.toHaveProperty(
        'refund_allocation',
      );
      expect(writes.invoiceItem.deleteMany).not.toHaveBeenCalled();

      await service.persistV2Snapshot(
        { ...tx, ...writes } as never,
        'tenant-1',
        'inv-1',
        prepared,
      );
      expect(writes.invoiceItem.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          invoice_id: 'inv-1',
          line_kind: 'ALTTEIL_VAT',
        },
      });
    });

    it('WHEN it is switched back to domestic THEN the Altteil line is billed again', async () => {
      await prepare('REVERSE_CHARGE');
      const prepared = await prepare('DOMESTIC');

      expect(prepared.snapshot.items.map((line) => line.description)).toContain(
        altteilText,
      );
      // 19 % of 400 + 50, plus 19 % of the old part.
      expect(prepared.snapshot.total_tax).toBe('95.00');
    });
  });

  it('writer gate disabled blocks commitment without fallback', async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'false';

    await expect(
      service.lockCommitmentContext(
        tx as never,
        'tenant-1',
        {
          sales_order_id: 'so-1',
          workshop_order_id: null,
          vehicle_sale_id: null,
        },
        new Date('2026-09-28'),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(siteContext.listAuthorizedSiteIds).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('locks an invoice row using both tenant and invoice identifiers', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'inv-1' }]);
    const lockInvoiceRow = (
      service as unknown as {
        lockInvoiceRow: (
          transaction: typeof tx,
          tenantId: string,
          invoiceId: string,
        ) => Promise<void>;
      }
    ).lockInvoiceRow.bind(service);

    await lockInvoiceRow(tx, 'tenant-1', 'inv-1');

    const [query, invoiceId, tenantId] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
      string,
    ];
    expect(query.join('')).toContain('FROM invoices');
    expect(query.join('')).toContain('FOR UPDATE');
    expect([invoiceId, tenantId]).toEqual(['inv-1', 'tenant-1']);
  });

  it('fails closed when the tenant-scoped invoice row is missing', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    const lockInvoiceRow = (
      service as unknown as {
        lockInvoiceRow: (
          transaction: typeof tx,
          tenantId: string,
          invoiceId: string,
        ) => Promise<void>;
      }
    ).lockInvoiceRow.bind(service);

    await expect(lockInvoiceRow(tx, 'tenant-1', 'inv-1')).rejects.toThrow(
      'Invoice not found',
    );
  });

  it('classifies workshop labor and catalog part lines separately', async () => {
    const prepared = await service.prepareV2Snapshot({
      tx: tx as never,
      tenantId: 'tenant-1',
      invoice: {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        customer_id: customer.id,
        vehicle_id: null,
        sales_order_id: null,
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        currency: 'EUR',
        status: InvoiceStatus.DRAFT,
        tax_mode: InvoiceTaxMode.STANDARD,
        cost_bearer: 'CUSTOMER' as const,
        warranty_claim_id: null,
        claim_group: null,
        discount_source_invoice_id: null,
        invoice_number: null,
        draft_number: 'RE-D-1',
        draft_number_seq: 1,
        origin: null,
        idempotency_key: null,
        date: new Date('2026-04-01'),
        date_day: new Date('2026-04-01T00:00:00.000Z'),
        due_date: new Date('2026-04-15'),
        due_date_manual: false,
        billing_round: 0,
        show_parts_discount: null,
        non_revenue_total: new Prisma.Decimal(0),
        fully_credited_at: null,
        tax_case: 'DOMESTIC',
        tax_case_evidence: null,
        supply_date_from: null,
        supply_date_to: null,
        total_net: new Prisma.Decimal(180),
        total_tax: new Prisma.Decimal(36),
        total_gross: new Prisma.Decimal(216),
        notes: null,
        internal_notes: null,
        snapshot: null,
        global_discount_type: null,
        global_discount_value: null,
        global_discount_target_gross: null,
        pdf_storage_bucket: null,
        pdf_storage_key: null,
        pdf_archive_bucket: null,
        pdf_archive_key: null,
        pdf_archive_generation: null,
        pdf_archive_sha256: null,
        pdf_generated_at: null,
        pdf_generation_error: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        customer,
        vehicle: null,
        items: [
          {
            id: 'line-labor',
            tenant_id: 'tenant-1',
            invoice_id: 'inv-1',
            catalog_item_id: null,
            workshop_task_line_item_id: null,
            is_shop_supplies: false,
            is_free_of_charge: false,
            non_revenue: null,
            nova_details: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            discount_overridden: false,
            warranty_claim_id: null,
            is_fixed_price: false,
            order_discount_type: null,
            order_discount_value: null,
            priced_at: null,
            position: 0,
            description: 'Brake labor',
            quantity: new Prisma.Decimal(2),
            unit_price: new Prisma.Decimal(80),
            gross_unit_price: null,
            tax_rate: new Prisma.Decimal(20),
            tax_reason: null,
            line_discount_type: null,
            line_discount_value: null,
            line_discount_gross: null,
            line_total: new Prisma.Decimal(160),
            revenue_group_name: 'Labor / workshop services',
            revenue_group_id: null,
            accounting_snapshot: null,
            line_kind: null,
            linked_line_id: null,
            sales_order_item_id: null,
            core_value_net: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: 'line-part',
            tenant_id: 'tenant-1',
            invoice_id: 'inv-1',
            catalog_item_id: 'part-1',
            workshop_task_line_item_id: null,
            is_shop_supplies: false,
            is_free_of_charge: false,
            non_revenue: null,
            nova_details: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            discount_overridden: false,
            warranty_claim_id: null,
            is_fixed_price: false,
            order_discount_type: null,
            order_discount_value: null,
            priced_at: null,
            position: 0,
            description: 'Brake pad',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal(20),
            gross_unit_price: null,
            tax_rate: new Prisma.Decimal(20),
            tax_reason: null,
            line_discount_type: null,
            line_discount_value: null,
            line_discount_gross: null,
            line_total: new Prisma.Decimal(20),
            revenue_group_name: 'Parts 20%',
            revenue_group_id: null,
            accounting_snapshot: null,
            line_kind: null,
            linked_line_id: null,
            sales_order_item_id: null,
            core_value_net: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      },
      invoiceNumber: 'RE-2026-0001',
    });

    expect(
      prepared.snapshot.items[0].accounting_allocation?.sourceCategoryKey,
    ).toBe(FIXED_SOURCE_CATEGORY_KEYS.LABOR);
    expect(
      prepared.snapshot.items[1].accounting_allocation?.sourceCategoryKey,
    ).toBe('revenue_group:5');
    expect(prepared.snapshot.template_version).toBe('invoice-brand-v1');
    expect(prepared.snapshot.branding).toMatchObject({
      schema_version: 1,
      profile_id: null,
      profile_revision: 0,
      preset_id: 'standard-v1',
      renderer_version: 'invoice-brand-v1',
      font_id: 'acp-sans-v1',
      logo: null,
    });
    expect(prepared.snapshot.branding?.resolved_at).toBe(
      prepared.snapshot.snapshot_created_at,
    );
    expect(tx.legalEntity.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0],
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.documentBrandProfile.findFirst.mock.invocationCallOrder[0],
    );
  });

  it('freezes the confirmed theme and exact READY logo generation', async () => {
    const logoAssetId = '3b825bc1-dcc9-4f2e-91fc-1b9905e6ba2e';
    const profile = {
      id: '8f507f3d-40e1-47c9-a451-73a2682c8b17',
      active_revision: 7,
      active_logo_asset_id: logoAssetId,
      active_theme: {
        schemaVersion: 1,
        presetId: 'standard-v1',
        logoAssetId,
        primaryColor: '#334155',
        secondaryColor: '#E5E7EB',
        fontId: 'acp-sans-v1',
        headerBand: 'primary',
        footerBand: 'secondary',
        headerText: 'Example GmbH',
        footerText: '',
      },
    };
    const asset = {
      id: logoAssetId,
      bucket: 'private-branding',
      object_key: 'tenant/entity/logo.png',
      object_generation: '1730000000000000',
      sha256: 'a'.repeat(64),
      detected_mime_type: 'image/png',
      pixel_width: 640,
      pixel_height: 240,
    };
    tx.documentBrandProfile.findFirst.mockResolvedValue(profile);
    tx.documentBrandAsset.findFirst.mockResolvedValue(asset);

    const prepared = await service.prepareV2Snapshot({
      tx: tx as never,
      tenantId: 'tenant-1',
      invoice: {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        customer_id: customer.id,
        vehicle_id: null,
        sales_order_id: null,
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        currency: 'EUR',
        status: InvoiceStatus.DRAFT,
        tax_mode: InvoiceTaxMode.STANDARD,
        invoice_number: null,
        draft_number: 'RE-D-1',
        draft_number_seq: 1,
        date: new Date('2026-04-01'),
        date_day: new Date('2026-04-01T00:00:00.000Z'),
        due_date: new Date('2026-04-15'),
        supply_date_from: null,
        supply_date_to: null,
        total_net: new Prisma.Decimal(100),
        total_tax: new Prisma.Decimal(20),
        total_gross: new Prisma.Decimal(120),
        notes: null,
        internal_notes: null,
        snapshot: null,
        global_discount_type: null,
        global_discount_value: null,
        global_discount_target_gross: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        customer,
        vehicle: null,
        items: [],
      } as never,
      invoiceNumber: 'RE-2026-0001',
    });

    expect(prepared.snapshot.branding).toMatchObject({
      profile_id: profile.id,
      profile_revision: 7,
      tokens: {
        primary_color: '#334155',
        header_band: 'primary',
        footer_band: 'secondary',
        header_text: 'Example GmbH',
      },
      logo: {
        asset_id: logoAssetId,
        bucket: 'private-branding',
        key: 'tenant/entity/logo.png',
        generation: '1730000000000000',
        sha256: 'a'.repeat(64),
        mime_type: 'image/png',
        width: 640,
        height: 240,
      },
    });
    expect(prepared.logoAssetId).toBe(logoAssetId);
    expect(
      tx.$queryRaw.mock.calls.map(([query]) => String(query)),
    ).toHaveLength(5);
  });

  it('persists the retained logo reference with the frozen invoice snapshot', async () => {
    const createReference = vi.fn();
    const invoiceUpdateMany = vi.fn();
    const itemUpdateMany = vi.fn();
    const tx = {
      invoice: { updateMany: invoiceUpdateMany },
      invoiceItem: { updateMany: itemUpdateMany },
      invoiceBrandAssetReference: { create: createReference },
    };
    const prepared = {
      snapshot: {
        date: '2026-09-01',
        total_net: '24.76',
        total_tax: '4.96',
        total_gross: '29.72',
        branding: {
          logo: { asset_id: 'asset-1' },
        },
        items: [{ id: 'item-1', accounting_allocation: {} }],
      },
      ownership: { siteId: 'site-1', legalEntityId: 'entity-1' },
      dueDate: new Date('2026-10-01'),
      supplyFrom: new Date('2026-09-01'),
      supplyTo: new Date('2026-09-01'),
      logoAssetId: 'asset-1',
    } as never;

    await service.persistV2Snapshot(
      tx as never,
      'tenant-1',
      'invoice-1',
      prepared,
    );

    expect(createReference).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        legal_entity_id: 'entity-1',
        invoice_id: 'invoice-1',
        asset_id: 'asset-1',
      },
    });
    expect(invoiceUpdateMany).toHaveBeenCalledWith({
      where: { id: 'invoice-1', tenant_id: 'tenant-1' },
      data: expect.objectContaining({
        date: new Date('2026-09-01T12:00:00.000Z'),
        total_net: new Prisma.Decimal('24.76'),
        total_tax: new Prisma.Decimal('4.96'),
        total_gross: new Prisma.Decimal('29.72'),
      }),
    });
    expect(itemUpdateMany).toHaveBeenCalledTimes(1);
  });

  it('refuses to issue text that its PDF could never show, before anything is written', async () => {
    const prepared = await service.prepareV2Snapshot({
      tx: tx as never,
      tenantId: 'tenant-1',
      // One printed line: the text sits in its description.
      invoice: draftInvoice({
        total_net: new Prisma.Decimal(160),
        total_tax: new Prisma.Decimal(32),
        total_gross: new Prisma.Decimal(192),
        items: [
          {
            id: 'line-labor',
            tenant_id: 'tenant-1',
            invoice_id: 'inv-1',
            catalog_item_id: null,
            workshop_task_line_item_id: null,
            is_shop_supplies: false,
            is_free_of_charge: false,
            non_revenue: null,
            nova_details: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            discount_overridden: false,
            warranty_claim_id: null,
            is_fixed_price: false,
            order_discount_type: null,
            order_discount_value: null,
            priced_at: null,
            position: 0,
            description: 'Reifen → getauscht',
            quantity: new Prisma.Decimal(2),
            unit_price: new Prisma.Decimal(80),
            gross_unit_price: null,
            tax_rate: new Prisma.Decimal(20),
            tax_reason: null,
            line_discount_type: null,
            line_discount_value: null,
            line_discount_gross: null,
            line_total: new Prisma.Decimal(160),
            revenue_group_name: 'Labor / workshop services',
            revenue_group_id: null,
            accounting_snapshot: null,
            line_kind: null,
            linked_line_id: null,
            sales_order_item_id: null,
            core_value_net: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
      invoiceNumber: 'RE-2026-0001',
    });
    const updateMany = vi.fn();

    await expect(
      service.persistV2Snapshot(
        { invoice: { updateMany } } as never,
        'tenant-1',
        'inv-1',
        prepared,
      ),
    ).rejects.toMatchObject({
      response: { code: 'PDF_TEXT_UNSUPPORTED_CHARACTER' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects incomplete seller identity with SELLER_IDENTITY_INCOMPLETE', async () => {
    tx.legalEntity.findFirst.mockResolvedValue({
      ...seller,
      vat_id: null,
      tax_number: null,
    });

    await expect(
      service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          cost_bearer: 'CUSTOMER' as const,
          warranty_claim_id: null,
          claim_group: null,
          discount_source_invoice_id: null,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          origin: null,
          idempotency_key: null,
          date: new Date('2026-04-01'),
          date_day: new Date('2026-04-01T00:00:00.000Z'),
          due_date: new Date('2026-04-15'),
          due_date_manual: false,
          billing_round: 0,
          show_parts_discount: null,
          non_revenue_total: new Prisma.Decimal(0),
          fully_credited_at: null,
          tax_case: 'DOMESTIC',
          tax_case_evidence: null,
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(100),
          total_tax: new Prisma.Decimal(20),
          total_gross: new Prisma.Decimal(120),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          pdf_storage_bucket: null,
          pdf_storage_key: null,
          pdf_archive_bucket: null,
          pdf_archive_key: null,
          pdf_archive_generation: null,
          pdf_archive_sha256: null,
          pdf_generated_at: null,
          pdf_generation_error: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer,
          vehicle: null,
          items: [],
        },
        invoiceNumber: '',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'SELLER_IDENTITY_INCOMPLETE',
        missingFields: ['vat_id'],
      },
    });
  });

  it('rejects incomplete customer identity with CUSTOMER_IDENTITY_INCOMPLETE', async () => {
    await expect(
      service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          cost_bearer: 'CUSTOMER' as const,
          warranty_claim_id: null,
          claim_group: null,
          discount_source_invoice_id: null,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          origin: null,
          idempotency_key: null,
          date: new Date('2026-04-01'),
          date_day: new Date('2026-04-01T00:00:00.000Z'),
          due_date: new Date('2026-04-15'),
          due_date_manual: false,
          billing_round: 0,
          show_parts_discount: null,
          non_revenue_total: new Prisma.Decimal(0),
          fully_credited_at: null,
          tax_case: 'DOMESTIC',
          tax_case_evidence: null,
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(100),
          total_tax: new Prisma.Decimal(20),
          total_gross: new Prisma.Decimal(120),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          pdf_storage_bucket: null,
          pdf_storage_key: null,
          pdf_archive_bucket: null,
          pdf_archive_key: null,
          pdf_archive_generation: null,
          pdf_archive_sha256: null,
          pdf_generated_at: null,
          pdf_generation_error: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer: { ...customer, address_street: null },
          vehicle: null,
          items: [],
        },
        invoiceNumber: '',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        missingFields: ['address_street'],
      },
    });
  });

  it('rejects AT B2B invoices above EUR 10,000 without customer UID', async () => {
    await expect(
      service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          cost_bearer: 'CUSTOMER' as const,
          warranty_claim_id: null,
          claim_group: null,
          discount_source_invoice_id: null,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          origin: null,
          idempotency_key: null,
          date: new Date('2026-04-01'),
          date_day: new Date('2026-04-01T00:00:00.000Z'),
          due_date: new Date('2026-04-15'),
          due_date_manual: false,
          billing_round: 0,
          show_parts_discount: null,
          non_revenue_total: new Prisma.Decimal(0),
          fully_credited_at: null,
          tax_case: 'DOMESTIC',
          tax_case_evidence: null,
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(8333.34),
          total_tax: new Prisma.Decimal(1666.67),
          total_gross: new Prisma.Decimal(10000.01),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          pdf_storage_bucket: null,
          pdf_storage_key: null,
          pdf_archive_bucket: null,
          pdf_archive_key: null,
          pdf_archive_generation: null,
          pdf_archive_sha256: null,
          pdf_generated_at: null,
          pdf_generation_error: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer: {
            ...customer,
            type: CustomerType.COMPANY,
            company_name: 'ACME GmbH',
            vat_id: null,
          },
          vehicle: null,
          items: [],
        },
        invoiceNumber: '',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'AT_RECIPIENT_UID_REQUIRED',
        missingFields: ['vat_id'],
      },
    });
  });

  function draftInvoice(
    overrides: Partial<
      Parameters<
        InvoiceSnapshotCommitService['prepareV2Snapshot']
      >[0]['invoice']
    > = {},
  ): Parameters<
    InvoiceSnapshotCommitService['prepareV2Snapshot']
  >[0]['invoice'] {
    return {
      id: 'inv-1',
      tenant_id: 'tenant-1',
      customer_id: customer.id,
      vehicle_id: null,
      sales_order_id: null,
      workshop_order_id: 'wo-1',
      vehicle_sale_id: null,
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      currency: 'EUR',
      status: InvoiceStatus.DRAFT,
      tax_mode: InvoiceTaxMode.STANDARD,
      cost_bearer: 'CUSTOMER' as const,
      warranty_claim_id: null,
      claim_group: null,
      discount_source_invoice_id: null,
      invoice_number: null,
      draft_number: 'RE-D-1',
      draft_number_seq: 1,
      origin: null,
      idempotency_key: null,
      date: new Date('2026-04-01'),
      date_day: new Date('2026-04-01T00:00:00.000Z'),
      due_date: new Date('2026-04-15'),
      due_date_manual: false,
      billing_round: 0,
      show_parts_discount: null,
      non_revenue_total: new Prisma.Decimal(0),
      fully_credited_at: null,
      tax_case: 'DOMESTIC',
      tax_case_evidence: null,
      supply_date_from: null,
      supply_date_to: null,
      total_net: new Prisma.Decimal(100),
      total_tax: new Prisma.Decimal(20),
      total_gross: new Prisma.Decimal(120),
      notes: null,
      internal_notes: null,
      snapshot: null,
      global_discount_type: null,
      global_discount_value: null,
      global_discount_target_gross: null,
      pdf_storage_bucket: null,
      pdf_storage_key: null,
      pdf_archive_bucket: null,
      pdf_archive_key: null,
      pdf_archive_generation: null,
      pdf_archive_sha256: null,
      pdf_generated_at: null,
      pdf_generation_error: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      customer,
      vehicle: null,
      items: [],
      ...overrides,
    };
  }

  function companyB2bInput(input: {
    totalGross: string;
    items?: never[];
  }): Parameters<InvoiceSnapshotCommitService['prepareV2Snapshot']>[0] {
    return {
      tx: tx as never,
      tenantId: 'tenant-1',
      invoice: draftInvoice({
        total_gross: new Prisma.Decimal(input.totalGross),
        customer: {
          ...customer,
          type: CustomerType.COMPANY,
          company_name: 'ACME GmbH',
          vat_id: null,
        },
        items: input.items ?? [],
      }),
      invoiceNumber: '',
    };
  }

  it('freezes a trade-in part payment on the snapshot', async () => {
    const prepared = await service.prepareV2Snapshot({
      ...companyB2bInput({ totalGross: '9000.00' }),
      inKindOffset: {
        description: '2016 Skoda Octavia',
        amount: new Prisma.Decimal('4000'),
      },
    });

    expect(prepared.snapshot.in_kind_offset).toEqual({
      description: '2016 Skoda Octavia',
      amount: '4000.00',
    });
  });

  it('does not count a manual negative line toward the AT UID threshold', async () => {
    const code = await service
      .prepareV2Snapshot(
        companyB2bInput({
          totalGross: '9700.00',
          items: [{ line_total: new Prisma.Decimal('-800.00') } as never],
        }),
      )
      .then(
        () => undefined,
        (error: { response?: { code?: string } }) => error.response?.code,
      );
    expect(code).not.toBe('AT_RECIPIENT_UID_REQUIRED');
  });

  it('rejects locked fiscal periods with FISCAL_PERIOD_LOCKED', async () => {
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
      lock_date: new Date('2026-12-31'),
    });

    await expect(
      service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          cost_bearer: 'CUSTOMER' as const,
          warranty_claim_id: null,
          claim_group: null,
          discount_source_invoice_id: null,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          origin: null,
          idempotency_key: null,
          date: new Date('2026-06-01'),
          date_day: new Date('2026-06-01T00:00:00.000Z'),
          due_date: new Date('2026-06-15'),
          due_date_manual: false,
          billing_round: 0,
          show_parts_discount: null,
          non_revenue_total: new Prisma.Decimal(0),
          fully_credited_at: null,
          tax_case: 'DOMESTIC',
          tax_case_evidence: null,
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(100),
          total_tax: new Prisma.Decimal(20),
          total_gross: new Prisma.Decimal(120),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          pdf_storage_bucket: null,
          pdf_storage_key: null,
          pdf_archive_bucket: null,
          pdf_archive_key: null,
          pdf_archive_generation: null,
          pdf_archive_sha256: null,
          pdf_generated_at: null,
          pdf_generation_error: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer,
          vehicle: null,
          items: [],
        },
        invoiceNumber: '',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'FISCAL_PERIOD_LOCKED',
      },
    });
  });

  describe('AUT-3314/AUT-3315: issuing dates the invoice today', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const lockDay = new Date(Date.now() - 20 * DAY_MS);
    const lockDate = new Date(
      `${lockDay.toISOString().slice(0, 10)}T00:00:00.000Z`,
    );
    // Shortly before midnight UTC: already the next calendar day in the site time zone (Europe/Vienna).
    const draftDate = new Date(
      `${new Date(lockDate.getTime() - 2 * DAY_MS).toISOString().slice(0, 10)}T23:30:00.000Z`,
    );
    const draftDay = calendarDateInTimeZone(draftDate);

    const lockedDraft = () =>
      draftInvoice({
        date: draftDate,
        date_day: draftDate,
        due_date: draftDate,
        workshop_order_id: 'wo-1',
      });

    it('issues with today as invoice date and keeps the supply date on the draft day', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });

      const prepared = await service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: lockedDraft(),
        invoiceNumber: '',
        issueNow: true,
      });

      const today = calendarDateInTimeZone(new Date());
      expect(prepared.snapshot.date).toBe(today);
      // Supply date: the draft's calendar day in the site time zone, as noon UTC (not the raw UTC day).
      expect(prepared.supplyFrom.toISOString()).toBe(
        `${draftDay}T12:00:00.000Z`,
      );
      expect(prepared.supplyTo.toISOString()).toBe(`${draftDay}T12:00:00.000Z`);
      // Due date follows the issue day (seller terms: 14 days), not the old draft day.
      expect(prepared.dueDate.toISOString()).toBe(
        `${addCalendarDays(today, 14)}T12:00:00.000Z`,
      );
    });

    it('rejects the locked draft date when the invoice is not issued now', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: lockDate,
      });

      await expect(
        service.prepareV2Snapshot({
          tx: tx as never,
          tenantId: 'tenant-1',
          invoice: lockedDraft(),
          invoiceNumber: '',
        }),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });

    it('issues into a month in closing only with the permission (AUT-4900)', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: null,
        closing_date: new Date(Date.now() + 5 * DAY_MS),
      });
      const issueAs = (role: string) =>
        asMember(role, () =>
          service.prepareV2Snapshot({
            tx: tx as never,
            tenantId: 'tenant-1',
            invoice: lockedDraft(),
            invoiceNumber: '',
            issueNow: true,
          }),
        );

      await expect(issueAs('SALES')).rejects.toMatchObject({
        response: { code: 'FISCAL_PERIOD_IN_CLOSING' },
      });
      await expect(issueAs('ACCOUNTING')).resolves.toMatchObject({
        snapshot: { date: calendarDateInTimeZone(new Date()) },
      });
    });

    it('still rejects when today is inside the lock too', async () => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: new Date(Date.now() + 5 * DAY_MS),
      });

      await expect(
        service.prepareV2Snapshot({
          tx: tx as never,
          tenantId: 'tenant-1',
          invoice: lockedDraft(),
          invoiceNumber: '',
          issueNow: true,
        }),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PERIOD_LOCKED' } });
    });

    const issue = (invoice: ReturnType<typeof lockedDraft>) => {
      tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
        lock_date: null,
      });
      return service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice,
        invoiceNumber: '',
        issueNow: true,
      });
    };

    it('AUT-3315: dates an old draft of an open period today and counts the term from today', async () => {
      const prepared = await issue(lockedDraft());

      const today = calendarDateInTimeZone(new Date());
      expect(prepared.snapshot.date).toBe(today);
      expect(prepared.dueDate.toISOString()).toBe(
        `${addCalendarDays(today, 14)}T12:00:00.000Z`,
      );
    });

    it('AUT-3315: keeps a due date set by hand', async () => {
      const manualDay = addCalendarDays(calendarDateInTimeZone(new Date()), 3);

      const prepared = await issue({
        ...lockedDraft(),
        due_date: new Date(`${manualDay}T12:00:00.000Z`),
        due_date_manual: true,
      });

      expect(prepared.dueDate.toISOString()).toBe(`${manualDay}T12:00:00.000Z`);
    });

    it('AUT-3315: rejects a hand-set due date before the issue day instead of replacing it', async () => {
      await expect(
        issue({ ...lockedDraft(), due_date_manual: true }),
      ).rejects.toMatchObject({
        response: { code: 'INVOICE_DUE_BEFORE_INVOICE_DATE' },
      });
    });
  });

  // AUT-1087 Scenario 5: a draft created before the change is recomputed with the per-rate rule on issue
  it('AUT-1087 S5: recomputes pre-change line-summed draft totals (4.96 on 2 x 12.38 at 20%) to per-rate totals (4.95 / 29.71) on commit', async () => {
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue({
      lock_date: null,
    });
    const commitTx = {
      ...tx,
      invoice: { updateMany: vi.fn() },
      invoiceItem: { updateMany: vi.fn() },
    };
    const lineItemBase = {
      tenant_id: 'tenant-1',
      invoice_id: 'inv-draft-prechange',
      catalog_item_id: 'part-1',
      workshop_task_line_item_id: null,
      is_shop_supplies: false,
      is_free_of_charge: false,
      non_revenue: null,
      nova_details: null,
      price_source: null,
      price_group_code: null,
      price_rule_id: null,
      price_rule_name: null,
      discount_overridden: false,
      warranty_claim_id: null,
      is_fixed_price: false,
      order_discount_type: null,
      order_discount_value: null,
      priced_at: null,
      position: 0,
      description: 'Pre-change part',
      quantity: new Prisma.Decimal('1'),
      unit_price: new Prisma.Decimal('12.38'),
      gross_unit_price: null,
      tax_rate: new Prisma.Decimal('20'),
      tax_reason: null,
      line_discount_type: null,
      line_discount_value: null,
      line_discount_gross: null,
      line_total: new Prisma.Decimal('12.38'),
      revenue_group_name: 'Parts 20%',
      revenue_group_id: null,
      accounting_snapshot: null,
      line_kind: null,
      linked_line_id: null,
      sales_order_item_id: null,
      core_value_net: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const snapshot = await service.commitV2Snapshot({
      tx: commitTx as never,
      tenantId: 'tenant-1',
      invoice: {
        id: 'inv-draft-prechange',
        tenant_id: 'tenant-1',
        customer_id: customer.id,
        vehicle_id: null,
        sales_order_id: null,
        workshop_order_id: 'wo-1',
        vehicle_sale_id: null,
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        currency: 'EUR',
        status: InvoiceStatus.DRAFT,
        tax_mode: InvoiceTaxMode.STANDARD,
        cost_bearer: 'CUSTOMER' as const,
        warranty_claim_id: null,
        claim_group: null,
        discount_source_invoice_id: null,
        invoice_number: null,
        draft_number: 'RE-D-1',
        draft_number_seq: 1,
        origin: null,
        idempotency_key: null,
        date: new Date('2026-06-01'),
        date_day: new Date('2026-06-01T00:00:00.000Z'),
        due_date: new Date('2026-06-15'),
        due_date_manual: false,
        billing_round: 0,
        show_parts_discount: null,
        non_revenue_total: new Prisma.Decimal(0),
        fully_credited_at: null,
        tax_case: 'DOMESTIC',
        tax_case_evidence: null,
        supply_date_from: null,
        supply_date_to: null,
        // Pre-change line-summed draft header: 2 x round(12.38 * 0.20) = 2 x 2.48 = 4.96
        total_net: new Prisma.Decimal('24.76'),
        total_tax: new Prisma.Decimal('4.96'),
        total_gross: new Prisma.Decimal('29.72'),
        notes: null,
        internal_notes: null,
        snapshot: null,
        global_discount_type: null,
        global_discount_value: null,
        global_discount_target_gross: null,
        pdf_storage_bucket: null,
        pdf_storage_key: null,
        pdf_archive_bucket: null,
        pdf_archive_key: null,
        pdf_archive_generation: null,
        pdf_archive_sha256: null,
        pdf_generated_at: null,
        pdf_generation_error: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        customer,
        vehicle: null,
        items: [
          { ...lineItemBase, id: 'line-1' },
          { ...lineItemBase, id: 'line-2' },
        ],
      },
      invoiceNumber: 'RE-2026-0100',
    });

    expect(snapshot.total_net).toBe('24.76');
    expect(snapshot.total_tax).toBe('4.95');
    expect(snapshot.total_gross).toBe('29.71');
    expect(snapshot.tax_breakdown).toEqual([
      { rate: '20.00', net: '24.76', tax: '4.95', gross: '29.71' },
    ]);
    expect(commitTx.invoice.updateMany).toHaveBeenCalledWith({
      where: { id: 'inv-draft-prechange', tenant_id: 'tenant-1' },
      data: expect.objectContaining({
        total_net: new Prisma.Decimal('24.76'),
        total_tax: new Prisma.Decimal('4.95'),
        total_gross: new Prisma.Decimal('29.71'),
        snapshot,
      }),
    });
  });

  it.each([
    {
      customerDays: 30,
      sellerDays: 14,
      text: 'Netto 30 Tage.',
      due: '2026-10-01',
    },
    {
      customerDays: 14,
      sellerDays: 30,
      text: 'Netto 14 Tage.',
      due: '2026-09-15',
    },
    {
      customerDays: 0,
      sellerDays: 14,
      text: 'Sofort zahlbar.',
      due: '2026-09-01',
    },
  ])(
    'uses customer payment terms over the legal entity default and never dates the due date before the invoice date (AUT-1170, customer $customerDays vs entity $sellerDays days)',
    async ({ customerDays, sellerDays, text, due }) => {
      tx.financeSettings.findFirst.mockResolvedValue(null);
      tx.legalEntity.findFirst.mockResolvedValue({
        ...seller,
        payment_terms_days: sellerDays,
      });
      const prepared = await service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          date: new Date('2026-09-01T10:00:00.000Z'),
          date_day: new Date('2026-09-01T00:00:00.000Z'),
          due_date: new Date('2026-09-15T10:00:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(100),
          total_tax: new Prisma.Decimal(20),
          total_gross: new Prisma.Decimal(120),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer: {
            ...customer,
            payment_terms_days: customerDays,
            payment_terms_text: text,
          },
          vehicle: null,
          items: [],
        } as never,
        invoiceNumber: 'RE-2026-0002',
      });

      expect(prepared.snapshot.due_date).toBe(due);
      expect(prepared.snapshot.due_date >= prepared.snapshot.date).toBe(true);
      expect(prepared.snapshot.payment_terms).toEqual({
        days: customerDays,
        text,
      });
    },
  );

  it('rejects with 422 INVOICE_PAYMENT_TERMS_MISSING and persists nothing when neither customer nor seller has payment terms', async () => {
    tx.financeSettings.findFirst.mockResolvedValue(null);
    tx.legalEntity.findFirst.mockResolvedValue({
      ...seller,
      payment_terms_days: null,
    });

    await expect(
      service.prepareV2Snapshot({
        tx: tx as never,
        tenantId: 'tenant-1',
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          customer_id: customer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          tax_mode: InvoiceTaxMode.STANDARD,
          invoice_number: null,
          draft_number: 'RE-D-1',
          draft_number_seq: 1,
          date: new Date('2026-09-01T10:00:00.000Z'),
          date_day: new Date('2026-09-01T00:00:00.000Z'),
          due_date: null,
          supply_date_from: null,
          supply_date_to: null,
          total_net: new Prisma.Decimal(100),
          total_tax: new Prisma.Decimal(20),
          total_gross: new Prisma.Decimal(120),
          notes: null,
          internal_notes: null,
          snapshot: null,
          global_discount_type: null,
          global_discount_value: null,
          global_discount_target_gross: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          customer: {
            ...customer,
            payment_terms_days: null,
          },
          vehicle: null,
          items: [],
        } as never,
        invoiceNumber: 'RE-2026-0003',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: 'INVOICE_PAYMENT_TERMS_MISSING',
      },
    });
  });
});
