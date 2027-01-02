import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CustomerBlockLevel,
  CustomerType,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { persistDraftInvoice } from './invoice-creation.helpers.js';
import {
  assertInvoicePayerMatchesOrder,
  executeIssueInvoice,
} from './invoice-issue.helpers.js';
import { loadOrderingCustomer } from './invoice-snapshot-commit.service.js';
import { buildInvoiceSnapshotV2 } from './invoice-snapshot-v2.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import { customerRow } from './invoice-fixtures.spec.support.js';

const totals = {
  subtotal: new Prisma.Decimal(0),
  taxTotal: new Prisma.Decimal(0),
  total: new Prisma.Decimal(0),
  totalNet: new Prisma.Decimal(0),
  totalTax: new Prisma.Decimal(0),
  totalGross: new Prisma.Decimal(0),
};

describe('invoice for a workshop order with a bill-to customer', () => {
  describe('draft creation', () => {
    const tx = {
      site: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      invoice: { create: vi.fn().mockResolvedValue({ items: [] }) },
    };
    beforeEach(() => vi.clearAllMocks());

    const persist = (order: {
      customer_id: string;
      bill_to_customer_id?: string | null;
    }) =>
      persistDraftInvoice(tx as never, {
        order: { id: 'wo-1', ...order },
        itemsData: [],
        totals,
        tenantId: 'tenant-1',
        orderSiteId: 'site-1',
      });

    it('issues the invoice to the bill-to customer', async () => {
      await persist({
        customer_id: 'cust-order',
        bill_to_customer_id: 'cust-payer',
      });
      expect(tx.invoice.create.mock.calls[0][0].data.customer_id).toBe(
        'cust-payer',
      );
    });

    it('issues the invoice to the order customer without a bill-to', async () => {
      await persist({ customer_id: 'cust-order', bill_to_customer_id: null });
      expect(tx.invoice.create.mock.calls[0][0].data.customer_id).toBe(
        'cust-order',
      );
    });
  });

  describe('ordering customer lookup', () => {
    const tx = { customer: { findFirst: vi.fn() } };
    beforeEach(() => vi.clearAllMocks());
    const invoice = (orderCustomerId: string | null) =>
      ({
        customer_id: 'cust-payer',
        workshop_order: { customer_id: orderCustomerId },
      }) as never;

    it('loads the order customer inside the tenant when it differs from the payer', async () => {
      tx.customer.findFirst.mockResolvedValue({ id: 'cust-order' });
      await expect(
        loadOrderingCustomer(tx as never, 'tenant-1', invoice('cust-order')),
      ).resolves.toEqual({ id: 'cust-order' });
      expect(tx.customer.findFirst).toHaveBeenCalledWith({
        where: { id: 'cust-order', tenant_id: 'tenant-1' },
      });
    });

    it.each([['cust-payer'], [null]])(
      'returns null when the order customer is %o',
      async (orderCustomerId) => {
        await expect(
          loadOrderingCustomer(
            tx as never,
            'tenant-1',
            invoice(orderCustomerId),
          ),
        ).resolves.toBeNull();
        expect(tx.customer.findFirst).not.toHaveBeenCalled();
      },
    );
  });

  describe('snapshot', () => {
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
    const payer = customerRow({
      id: 'cust-payer',
      type: CustomerType.COMPANY,
      company_name: 'Synthetic Leasing GmbH',
      first_name: 'Synthetic',
      last_name: 'Leasing',
      email: 'billing@leasing.example',
      payment_terms_days: 30,
      address_street: 'Leasingweg 1',
      address_city: 'Wien',
      address_zip: '1010',
      address_country: 'AT',
    });
    const orderer = customerRow({
      id: 'cust-order',
      type: CustomerType.PRIVATE,
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada@example.com',
    });

    const build = (orderingCustomer?: typeof orderer | null) =>
      buildInvoiceSnapshotV2({
        invoice: {
          id: 'inv-1',
          tenant_id: 'tenant-1',
          invoice_number: 'RE-2026-0001',
          customer_id: payer.id,
          vehicle_id: null,
          sales_order_id: null,
          workshop_order_id: 'wo-1',
          vehicle_sale_id: null,
          site_id: 'site-1',
          legal_entity_id: seller.id,
          tax_mode: InvoiceTaxMode.STANDARD,
          status: InvoiceStatus.DRAFT,
          date: new Date('2026-09-20T10:00:00.000Z'),
          due_date: new Date('2026-10-04T10:00:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
          currency: 'EUR',
          global_discount_type: null,
          global_discount_value: null,
          total_net: new Prisma.Decimal(0),
          total_tax: new Prisma.Decimal(0),
          total_gross: new Prisma.Decimal(0),
          notes: null,
          items: [],
          customer: payer,
          vehicle: null,
        } as never,
        seller,
        siteId: 'site-1',
        legalEntityId: seller.id,
        lineAllocations: [
          {
            id: 'line-1',
            description: 'Service',
            quantity: new Prisma.Decimal('1.000'),
            unitPrice: new Prisma.Decimal('100.00'),
            grossUnitPrice: null,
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
        orderingCustomer,
      });

    it('freezes the bill-to as recipient with its email and terms, and the order customer as ordering customer', () => {
      const snapshot = build(orderer);
      expect(snapshot.customer.email).toBe('billing@leasing.example');
      expect(snapshot.customer.email).not.toBe('ada@example.com');
      expect(snapshot.payment_terms.days).toBe(30);
      expect(snapshot.ordering_customer).toEqual({
        type: CustomerType.PRIVATE,
        company_name: null,
        first_name: 'Ada',
        last_name: 'Lovelace',
      });
      expect(snapshot.ordering_customer).not.toHaveProperty('email');
    });

    it('has no ordering customer without a bill-to', () => {
      expect(build(null)).not.toHaveProperty('ordering_customer');
      expect(build()).not.toHaveProperty('ordering_customer');
    });

    it('keeps a finalised snapshot unchanged when the bill-to data changes later', () => {
      const snapshot = build(orderer);
      const stored = JSON.parse(JSON.stringify(snapshot));
      const rendered = toRenderableInvoiceSnapshot(
        stored,
        'RE-2026-0001',
        'inv-1',
      );
      payer.company_name = 'Renamed GmbH';
      payer.email = 'other@leasing.example';
      orderer.last_name = 'Changed';
      expect(rendered).not.toBeNull();
      expect(
        toRenderableInvoiceSnapshot(stored, 'RE-2026-0001', 'inv-1'),
      ).toEqual(rendered);
      expect(rendered?.customer.company_name).toBe('Synthetic Leasing GmbH');
      expect(rendered?.ordering_customer?.last_name).toBe('Lovelace');
    });
  });

  describe('payer still matches the order at issue', () => {
    const order = (customer: string, billTo: string | null) => ({
      customer_id: customer,
      bill_to_customer_id: billTo,
    });

    it.each([
      ['bill-to unchanged', 'cust-payer', order('cust-order', 'cust-payer')],
      ['no bill-to, order customer', 'cust-order', order('cust-order', null)],
    ])('passes with %s', (_label, invoiceCustomer, workshop_order) => {
      expect(() =>
        assertInvoicePayerMatchesOrder({
          customer_id: invoiceCustomer,
          workshop_order,
        }),
      ).not.toThrow();
    });

    it.each([
      ['bill-to changed to another payer', order('cust-order', 'cust-other')],
      ['bill-to cleared after the draft', order('cust-order', null)],
    ])('refuses when the %s', (_label, workshop_order) => {
      expect(() =>
        assertInvoicePayerMatchesOrder({
          customer_id: 'cust-payer',
          workshop_order,
        }),
      ).toThrow(ConflictException);
    });
  });

  describe('finalisation', () => {
    it('is refused when the bill-to customer is blocked for invoicing', async () => {
      const draft = {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        status: InvoiceStatus.DRAFT,
        workshop_order_id: 'wo-1',
        invoice_number: null,
        items: [],
        customer: {
          id: 'cust-payer',
          block_level: CustomerBlockLevel.INVOICING,
          block_reason: 'Open balance',
        },
        vehicle: null,
        customer_id: 'cust-payer',
        workshop_order: {
          id: 'wo-1',
          customer_id: 'cust-order',
          bill_to_customer_id: 'cust-payer',
        },
      };
      const tx = {
        invoice: { findFirst: vi.fn().mockResolvedValue(draft) },
      };
      const snapshotCommit = {
        lockCommitmentContext: vi.fn().mockResolvedValue({}),
        lockInvoiceRow: vi.fn(),
        prepareV2Snapshot: vi.fn(),
      };
      await expect(
        executeIssueInvoice(tx as never, {
          authorizedSiteIds: ['site-1'],
          tenantId: 'tenant-1',
          invoiceId: 'inv-1',
          snapshotCommit: snapshotCommit as never,
          domainEventStore: { appendInTx: vi.fn() },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(snapshotCommit.prepareV2Snapshot).not.toHaveBeenCalled();
    });
  });
});
