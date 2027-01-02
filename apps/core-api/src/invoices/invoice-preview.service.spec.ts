import { describe, expect, it, vi } from 'vitest';
import {
  CustomerType,
  InvoiceStatus,
  InvoiceTaxMode,
  LegalEntityCountry,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import { customerRow } from './invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import type {
  TypstRenderInput,
  TypstRenderer,
} from '../pdf-typst/typst-renderer.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import type { InvoiceSnapshotCommitService } from './invoice-snapshot-commit.service.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../finance/accounting-profile/accounting-profile.types.js';
import { InvoicePreviewService } from './invoice-preview.service.js';
import { InvoiceSnapshotCommitService as RealCommitService } from './invoice-snapshot-commit.service.js';

const MARKER = 'INTERNAL-ONLY-kulanz-4711';
const REMARK = 'Anmerkung-auf-der-Rechnung-815';

const seller = {
  id: 'le-1',
  tenant_id: 'tenant-1',
  name: 'E2E GmbH',
  country_iso: LegalEntityCountry.AT,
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
  private_owner: false,
  seller_contact_name: null,
  electronic_address: null,
  electronic_address_scheme: null,
  payment_means_code: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
  shop_supplies_enabled: false,
  shop_supplies_percent: null,
  shop_supplies_base: 'BOTH' as const,
  shop_supplies_cap_net: null,
  shop_supplies_revenue_group: null,
  loaner_driver_retention_months: null,
  small_amount_invoice_limit: null,
  rksv_mode: RksvMode.OFF,
  vat_taxation: null,
  at_core_value_taxation: false,
  freight_in_inventory_cost: true,
  print_service_advisor: false,
  repair_order_requirement: 'REMIND' as const,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function invoiceRow(status: InvoiceStatus, notes: string | null) {
  return {
    id: 'inv-1',
    tenant_id: 'tenant-1',
    invoice_number: status === InvoiceStatus.DRAFT ? null : 'RE-2026-0001',
    customer_id: 'cust-1',
    vehicle_id: null,
    sales_order_id: null,
    workshop_order_id: 'wo-1',
    vehicle_sale_id: null,
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    tax_mode: InvoiceTaxMode.STANDARD,
    cost_bearer: 'CUSTOMER' as const,
    warranty_claim_id: null,
    status,
    date: new Date('2026-09-20T10:00:00.000Z'),
    due_date: new Date('2026-10-04T10:00:00.000Z'),
    supply_date_from: null,
    supply_date_to: null,
    currency: 'EUR',
    global_discount_type: null,
    global_discount_value: null,
    total_net: new Prisma.Decimal('100.00'),
    total_tax: new Prisma.Decimal('20.00'),
    total_gross: new Prisma.Decimal('120.00'),
    notes,
    internal_notes: MARKER,
    items: [],
    customer: customerRow({
      id: 'cust-1',
      type: CustomerType.PRIVATE,
      first_name: 'Max',
      last_name: 'Mustermann',
      address_street: 'Kundenstraße 2',
      address_city: 'Wien',
      address_zip: '1020',
      address_country: 'AT',
      company_name: null,
    }),
    vehicle: null,
    workshop_order: null,
  };
}

function snapshotFor(row: ReturnType<typeof invoiceRow>, locale: 'de' | 'en') {
  return buildInvoiceSnapshotV2({
    invoice: row as never,
    seller,
    siteId: 'site-1',
    legalEntityId: seller.id,
    lineAllocations: [
      {
        id: 'line-1',
        description: 'Service',
        quantity: new Prisma.Decimal('1.000'),
        unitPrice: new Prisma.Decimal('100.00'),
        taxRate: new Prisma.Decimal('20.00'),
        lineDiscountType: null,
        lineDiscountValue: null,
        revenueGroupName: 'Sales',
        accountingAllocation: {
          profileCode: 'ACP-DATEV-DE-EUR-1',
          profileVersion: 1,
          sourceCategoryKey: 'manual_line',
          sourceCategoryLabel: 'Manual invoice lines',
          revenueAccount: '8400',
          debtorAccount: '1000',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          taxTreatment: 'automatic',
          buKey: null,
          countryIso: 'AT',
          currency: 'EUR',
        },
      },
    ],
    documentLocale: locale,
  });
}

/** Records what reaches the template; the real compile is covered by the document specs. */
function fakeRenderer() {
  const inputs: TypstRenderInput[] = [];
  const typst = {
    render: (input: TypstRenderInput) => {
      inputs.push(input);
      return Promise.resolve(Buffer.from('pdf'));
    },
  };
  return {
    renderer: new InvoicePdfRenderer(typst as unknown as TypstRenderer),
    /** The template input of the only preview rendered, as searchable text. */
    rendered: () => JSON.stringify(inputs[0]?.snapshot),
    watermark: () =>
      (inputs[0]?.snapshot as { watermark: string | null }).watermark,
  };
}

const noLogoStorage = {} as DocumentBrandingAssetStorage;

function setup(row: ReturnType<typeof invoiceRow>, locale: 'de' | 'en' = 'de') {
  const header = {
    id: row.id,
    status: row.status,
    invoice_number: row.invoice_number,
    snapshot:
      row.status === InvoiceStatus.DRAFT ? null : snapshotFor(row, locale),
  };
  const tx = {
    invoice: { findFirst: vi.fn().mockResolvedValue(row) },
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({ site_id: 'site-1' }),
    },
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
    },
  };
  const prisma = {
    client: { invoice: { findFirst: vi.fn().mockResolvedValue(header) } },
    $transaction: vi.fn((cb: (t: unknown) => unknown) => cb(tx)),
  };
  const snapshotCommit = {
    prepareV2Snapshot: vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve({ snapshot: snapshotFor(row, locale) }),
      ),
  };
  const typst = fakeRenderer();
  const service = new InvoicePreviewService(
    prisma as unknown as PrismaService,
    typst.renderer,
    snapshotCommit as unknown as InvoiceSnapshotCommitService,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService,
    {
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
    } as unknown as SiteContextService,
    noLogoStorage,
  );
  return { service, prisma, snapshotCommit, ...typst };
}

describe('InvoicePreviewService', () => {
  it('draft: customer document with the watermark, no number, and the invoice remark but never the internal note', async () => {
    const { service, snapshotCommit, rendered, watermark } = setup(
      invoiceRow(InvoiceStatus.DRAFT, REMARK),
    );
    const preview = await service.getPreview('inv-1');

    expect(preview).toEqual(Buffer.from('pdf'));
    expect(watermark()).toBe('ENTWURF');
    expect(rendered()).toContain(REMARK);
    expect(rendered()).not.toContain(MARKER);
    expect(snapshotCommit.prepareV2Snapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceNumber: '',
        lockInvoiceRow: false,
        lockLogo: false,
        commitmentContext: expect.objectContaining({
          ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
        }),
      }),
    );
  });

  it('draft: the real snapshot build only reads (no lock, no raw SQL, no write) and the row is untouched', async () => {
    const row = {
      ...invoiceRow(InvoiceStatus.DRAFT, REMARK),
      items: [
        {
          id: 'line-labor',
          tenant_id: 'tenant-1',
          invoice_id: 'inv-1',
          catalog_item_id: null,
          workshop_task_line_item_id: null,
          is_shop_supplies: false,
          position: 0,
          description: 'Brake labor',
          quantity: new Prisma.Decimal(2),
          unit_price: new Prisma.Decimal(80),
          gross_unit_price: null,
          tax_rate: new Prisma.Decimal(20),
          line_discount_type: null,
          line_discount_value: null,
          line_total: new Prisma.Decimal(160),
          revenue_group_name: 'Labor / workshop services',
          revenue_group_id: null,
          accounting_snapshot: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
    };
    const before = JSON.stringify(row);
    const calls: string[] = [];
    const fixtures: Record<string, unknown> = {
      'workshopOrder.findFirst': { site_id: 'site-1' },
      'site.findFirst': {
        id: 'site-1',
        legal_entity_id: 'le-1',
        timezone: 'Europe/Vienna',
      },
      'legalEntity.findFirst': seller,
      'legalEntityAccountingProfile.findFirst': {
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
        ],
      },
      'invoice.findFirst': row,
      'customFieldDefinition.findMany': [],
    };
    const tx = new Proxy(
      {},
      {
        get: (_target, name: string) => {
          if (name.startsWith('$')) {
            return (...args: unknown[]) => {
              calls.push(name);
              return Promise.resolve(args.length ? [] : null);
            };
          }
          return new Proxy(
            {},
            {
              get: (_inner, method: string) => () => {
                calls.push(`${name}.${method}`);
                return Promise.resolve(fixtures[`${name}.${method}`] ?? null);
              },
            },
          );
        },
      },
    );
    const prisma = {
      client: {
        invoice: {
          findFirst: vi.fn().mockResolvedValue({
            id: row.id,
            status: row.status,
            invoice_number: null,
            snapshot: null,
          }),
        },
      },
      $transaction: vi.fn((cb: (t: unknown) => unknown) => cb(tx)),
    };
    const typst = fakeRenderer();
    const service = new InvoicePreviewService(
      prisma as unknown as PrismaService,
      typst.renderer,
      new RealCommitService({
        listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
      } as unknown as SiteContextService),
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      } as unknown as TenantContextService,
      {
        listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
      } as unknown as SiteContextService,
      noLogoStorage,
    );

    await service.getPreview('inv-1');

    expect(typst.rendered()).toContain('Brake labor');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => !/\.(find|count)/.test(call))).toEqual([]);
    expect(JSON.stringify(row)).toBe(before);
  });

  it('draft in English: watermark reads DRAFT', async () => {
    const { service, watermark } = setup(
      invoiceRow(InvoiceStatus.DRAFT, null),
      'en',
    );
    await service.getPreview('inv-1');
    expect(watermark()).toBe('DRAFT');
  });

  it('issued: frozen document with its number and without watermark', async () => {
    const { service, prisma, rendered, watermark } = setup(
      invoiceRow(InvoiceStatus.ISSUED, null),
    );
    await service.getPreview('inv-1');
    expect(rendered()).toContain('RE-2026-0001');
    expect(watermark()).toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('other site or tenant: not found', async () => {
    const { service, prisma } = setup(invoiceRow(InvoiceStatus.DRAFT, null));
    prisma.client.invoice.findFirst.mockResolvedValue(null);
    await expect(service.getPreview('inv-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
