import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AT_LINE_TAX } from './line-tax-rate.spec.support.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  DiscountType,
  InvoiceStatus,
  Prisma,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  assertDiscountPair,
  assertOrderInvoiceable,
  buildDraftInvoiceLineItem,
  buildDraftInvoiceLinesFromOrder,
  buildInvoiceCustomerAddressSnapshot,
  buildInvoiceDueDate,
  calculateInvoiceTotals,
  loadAndLockWorkshopOrderForInvoice,
  persistDraftInvoice,
  validateCustomerAddress,
} from './invoice-creation.helpers.js';
import { executeCreateDraftInvoice } from './invoice-split-creation.helpers.js';

describe('invoice-creation.helpers', () => {
  describe('validateCustomerAddress', () => {
    it('throws BadRequestException when customer is null or undefined', () => {
      expect(() => validateCustomerAddress(null)).toThrow(BadRequestException);
      expect(() => validateCustomerAddress(undefined)).toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when street is missing or whitespace', () => {
      expect(() =>
        validateCustomerAddress({
          street: '',
          city: 'Vienna',
          postal_code: '1010',
          country: 'Austria',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        validateCustomerAddress({
          street: '   ',
          city: 'Vienna',
          postal_code: '1010',
          country: 'Austria',
        }),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException when city is missing', () => {
      expect(() =>
        validateCustomerAddress({
          street: 'Main St 1',
          city: null,
          postal_code: '1010',
          country: 'Austria',
        }),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException when postal_code is missing', () => {
      expect(() =>
        validateCustomerAddress({
          street: 'Main St 1',
          city: 'Vienna',
          postal_code: undefined,
          country: 'Austria',
        }),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException when country is missing', () => {
      expect(() =>
        validateCustomerAddress({
          street: 'Main St 1',
          city: 'Vienna',
          postal_code: '1010',
          country: '',
        }),
      ).toThrow(BadRequestException);
    });

    it('passes when complete with street/city/postal_code/country', () => {
      expect(() =>
        validateCustomerAddress({
          street: 'Main St 1',
          city: 'Vienna',
          postal_code: '1010',
          country: 'Austria',
        }),
      ).not.toThrow();
    });

    it('passes when complete using address_street/address_city/address_zip/address_country', () => {
      expect(() =>
        validateCustomerAddress({
          address_street: 'Ringstrasse 5',
          address_city: 'Graz',
          address_zip: '8010',
          address_country: 'Austria',
        }),
      ).not.toThrow();
    });
  });

  describe('buildInvoiceCustomerAddressSnapshot', () => {
    it('returns normalized address snapshot with trimmed fields', () => {
      const snapshot = buildInvoiceCustomerAddressSnapshot({
        street: '  Kärntner Strasse 10  ',
        city: '  Vienna  ',
        postal_code: '  1010  ',
        country: '  AT  ',
      });

      expect(snapshot).toEqual({
        street: 'Kärntner Strasse 10',
        city: 'Vienna',
        postal_code: '1010',
        country: 'AT',
      });
    });

    it('throws when address is incomplete', () => {
      expect(() =>
        buildInvoiceCustomerAddressSnapshot({
          street: 'Kärntner Strasse 10',
          city: 'Vienna',
          postal_code: null,
          country: 'AT',
        }),
      ).toThrow(BadRequestException);
    });
  });

  describe('assertDiscountPair', () => {
    it('passes when both type and value are absent', () => {
      expect(() => assertDiscountPair('Line 1', null, null)).not.toThrow();
      expect(() =>
        assertDiscountPair('Line 1', undefined, undefined),
      ).not.toThrow();
    });

    it('passes when both type and value are present', () => {
      expect(() =>
        assertDiscountPair('Line 1', DiscountType.PERCENTAGE, 10),
      ).not.toThrow();
    });

    it('throws BadRequestException when only type is provided', () => {
      expect(() =>
        assertDiscountPair('Line 1', DiscountType.PERCENTAGE, null),
      ).toThrow(BadRequestException);
    });

    it('throws BadRequestException when only value is provided', () => {
      expect(() => assertDiscountPair('Line 1', null, 10)).toThrow(
        BadRequestException,
      );
    });
  });

  describe('buildInvoiceDueDate', () => {
    it('calculates due date with default 14 days', () => {
      const from = new Date('2026-05-01T00:00:00.000Z');
      const due = buildInvoiceDueDate(from);
      expect(due.toISOString().slice(0, 10)).toBe('2026-05-15');
    });

    it('calculates due date with custom due days', () => {
      const from = new Date('2026-05-01T00:00:00.000Z');
      const due = buildInvoiceDueDate(from, 30);
      expect(due.toISOString().slice(0, 10)).toBe('2026-05-31');
    });
  });

  describe('buildDraftInvoiceLineItem', () => {
    it('stores workshop task line id when provided', () => {
      const line = buildDraftInvoiceLineItem(
        {
          id: 'wtl-abc',
          description: 'Labor',
          quantity: 1,
          unit_price: 90,
          tax_rate: 20,
        },
        0,
        'tenant-123',
      );
      expect(line.workshop_task_line_item_id).toBe('wtl-abc');
    });

    it('snapshots unit price, description, and tax rate', () => {
      const line = buildDraftInvoiceLineItem(
        {
          catalog_item_id: 'cat-1',
          description: 'Brake Fluid Flush',
          quantity: 2,
          unit_price: 45,
          tax_rate: 20,
        },
        0,
        'tenant-123',
      );

      expect(line.tenant_id).toBe('tenant-123');
      expect(line.workshop_task_line_item_id).toBeNull();
      expect(line.catalog_item_id).toBe('cat-1');
      expect(line.description).toBe('Brake Fluid Flush');
      expect(line.quantity).toEqual(new Prisma.Decimal(2));
      expect(line.unit_price).toEqual(new Prisma.Decimal(45));
      expect(line.tax_rate).toEqual(new Prisma.Decimal(20));
      expect(line.line_total).toEqual(new Prisma.Decimal(90));
      expect(line.revenue_group_name).toBeNull();
    });

    it('AUT-2595: labor and fee lines take the configured default groups', () => {
      const defaults = {
        labor: { id: 4, name: 'Arbeit 20%' },
        fee: { id: 5, name: 'Nebenleistungen 20%' },
      };
      const labor = buildDraftInvoiceLineItem(
        {
          description: 'Brake Inspection Labor',
          quantity: 1.5,
          unit_price: 80,
          tax_rate: 20,
          type: 'LABOR',
        },
        0,
        'tenant-1',
        defaults,
      );
      const fee = buildDraftInvoiceLineItem(
        {
          description: 'Leihwagen',
          quantity: 2,
          unit_price: 35,
          type: 'FEE',
          tax_rate: 20,
        },
        1,
        'tenant-1',
        defaults,
      );

      expect(labor).toMatchObject({
        revenue_group_id: 4,
        revenue_group_name: 'Arbeit 20%',
      });
      expect(fee).toMatchObject({
        revenue_group_id: 5,
        revenue_group_name: 'Nebenleistungen 20%',
      });
    });

    it('AUT-2595: a shop-supplies FEE line keeps its named group over the fee default', () => {
      const line = buildDraftInvoiceLineItem(
        {
          description: 'Kleinmaterial',
          quantity: 1,
          unit_price: 5,
          tax_rate: 20,
          type: 'FEE',
          is_shop_supplies: true,
          revenue_group_name: 'Kleinmaterial 20%',
        },
        0,
        'tenant-1',
        {
          fee: { id: 5, name: 'Nebenleistungen 20%' },
          named: new Map([
            ['Kleinmaterial 20%', { id: 8, name: 'Kleinmaterial 20%' }],
          ]),
        },
      );

      expect(line).toMatchObject({
        revenue_group_id: 8,
        revenue_group_name: 'Kleinmaterial 20%',
      });
    });

    it('AUT-2595: without a configured default the line has no group (no English fixed name)', () => {
      const line = buildDraftInvoiceLineItem({
        description: 'Brake Inspection Labor',
        quantity: 1,
        unit_price: 80,
        tax_rate: 20,
        type: 'LABOR',
      });

      expect(line.revenue_group_id).toBeNull();
      expect(line.revenue_group_name).toBeNull();
    });

    it('preserves custom revenue_group_name if specified', () => {
      const line = buildDraftInvoiceLineItem({
        description: 'Parts line',
        quantity: 1,
        unit_price: 50,
        tax_rate: 20,
        type: 'PART',
        revenue_group_name: 'Custom Parts Revenue',
      });

      expect(line.revenue_group_name).toBe('Custom Parts Revenue');
    });

    it('snapshots discount type and value when both are provided', () => {
      const line = buildDraftInvoiceLineItem({
        description: 'Discounted service',
        quantity: 1,
        unit_price: 100,
        tax_rate: 20,
        line_discount_type: DiscountType.FLAT_AMOUNT,
        line_discount_value: 15,
      });

      expect(line.line_discount_type).toBe(DiscountType.FLAT_AMOUNT);
      expect(line.line_discount_value).toEqual(new Prisma.Decimal(15));
    });

    it('throws BadRequestException if discount pair is invalid', () => {
      expect(() =>
        buildDraftInvoiceLineItem(
          {
            description: 'Invalid discount',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: null,
          },
          2,
        ),
      ).toThrow(BadRequestException);
    });
  });

  describe('calculateInvoiceTotals', () => {
    it('keeps the net-priced lines on per-rate VAT in a mixed-price invoice', () => {
      const totals = calculateInvoiceTotals([
        {
          quantity: 1,
          unit_price: '10.00',
          tax_rate: 20,
          gross_unit_price: '12.00',
        },
        ...Array.from({ length: 3 }, () => ({
          quantity: 1,
          unit_price: '10.02',
          tax_rate: 20,
        })),
      ]);

      expect([
        totals.totalTax.toFixed(2),
        totals.roundingAmount?.toFixed(2),
        totals.totalGross.toFixed(2),
      ]).toEqual(['8.01', '0.00', '48.07']);
    });

    it('correctly calculates totals for multiple items with different tax rates and quantities', () => {
      const lineItems = [
        {
          quantity: new Prisma.Decimal(2),
          unit_price: new Prisma.Decimal(50),
          tax_rate: new Prisma.Decimal(20), // net: 100, tax: 20
        },
        {
          quantity: 3,
          unit_price: 10,
          tax_rate: 10, // net: 30, tax: 3
        },
        {
          quantity: 1,
          unit_price: 100,
          tax_rate: 20, // net: 100, tax: 20
        },
      ];

      const totals = calculateInvoiceTotals(lineItems);

      expect(totals.subtotal).toEqual(new Prisma.Decimal(230));
      expect(totals.taxTotal).toEqual(new Prisma.Decimal(43));
      expect(totals.total).toEqual(new Prisma.Decimal(273));
      expect(totals.totalNet).toEqual(totals.subtotal);
      expect(totals.totalTax).toEqual(totals.taxTotal);
      expect(totals.totalGross).toEqual(totals.total);
    });

    it('handles empty line items returning zero totals', () => {
      const totals = calculateInvoiceTotals([]);

      expect(totals.subtotal).toEqual(new Prisma.Decimal(0));
      expect(totals.taxTotal).toEqual(new Prisma.Decimal(0));
      expect(totals.total).toEqual(new Prisma.Decimal(0));
    });

    it('AUT-1087: rounds tax half-up per tax rate on summed net so 2 x 12.38 at 20% matches snapshot (24.76 / 4.95 / 29.71)', () => {
      const totals = calculateInvoiceTotals([
        { id: 'l1', quantity: 1, unit_price: 12.38, tax_rate: 20 },
        { id: 'l2', quantity: 1, unit_price: 12.38, tax_rate: 20 },
      ]);

      expect(totals.totalNet.toFixed(2)).toBe('24.76');
      expect(totals.totalTax.toFixed(2)).toBe('4.95');
      expect(totals.totalGross.toFixed(2)).toBe('29.71');
    });

    it('applies line and global discounts when calculating totals', () => {
      const totals = calculateInvoiceTotals(
        [
          {
            id: 'l1',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: 10,
          },
        ],
        DiscountType.FLAT_AMOUNT,
        new Prisma.Decimal('10.00'),
      );

      expect(totals.totalNet.toFixed(2)).toBe('80.00');
      expect(totals.totalTax.toFixed(2)).toBe('16.00');
      expect(totals.totalGross.toFixed(2)).toBe('96.00');
    });

    // AUT-1087 Scenario 3 & Anti-criterion 4: gross workshop prices convert to net, VAT uses per-rate formula, residual cent lands in RoundingAmount / BT-114
    it.each([
      {
        label: '3 x 10.00 gross at 20% (net 24.99, tax 5.00, BT-114 0.01)',
        unitPrice: '10.00',
        taxRate: '20',
        count: 3,
        expectedUnitNet: '8.33',
        expectedNet: '24.99',
        expectedTax: '5.00',
        expectedRounding: '0.01',
        expectedGross: '30.00',
      },
      {
        label:
          '2 x 10.00 gross at 19% (net 16.80, tax 3.19 not 3.20, BT-114 0.01)',
        unitPrice: '10.00',
        taxRate: '19',
        count: 2,
        expectedUnitNet: '8.40',
        expectedNet: '16.80',
        expectedTax: '3.19',
        expectedRounding: '0.01',
        expectedGross: '20.00',
      },
    ])(
      'AUT-1087 S3/Anti-criterion 4: $label',
      ({
        unitPrice,
        taxRate,
        count,
        expectedUnitNet,
        expectedNet,
        expectedTax,
        expectedRounding,
        expectedGross,
      }) => {
        const lines = Array.from({ length: count }, (_, idx) => ({
          id: `gross-${idx + 1}`,
          description: 'Gross workshop item',
          quantity: 1,
          unit_price: expectedUnitNet,
          gross_unit_price: unitPrice,
          tax_rate: taxRate,
        }));

        const draftLine = buildDraftInvoiceLineItem(lines[0], 0, 'tenant-1');
        expect(draftLine.unit_price).toEqual(
          new Prisma.Decimal(expectedUnitNet),
        );

        const totals = calculateInvoiceTotals(lines);
        expect(totals.totalNet.toFixed(2)).toBe(expectedNet);
        // Tax strictly equals half-up(summed net * rate); residual cent is never absorbed into tax
        expect(totals.totalTax.toFixed(2)).toBe(expectedTax);
        expect(totals.roundingAmount?.toFixed(2)).toBe(expectedRounding);
        expect(totals.totalGross.toFixed(2)).toBe(expectedGross);
      },
    );
  });

  describe('assertOrderInvoiceable', () => {
    it('throws 409 WORKSHOP_ORDER_ALREADY_INVOICED when workshop order is already invoiced', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.COMPLETED,
          invoices: [{ id: 'inv-1' }],
          customer_id: 'cust-1',
          site_id: 'site-1',
        }),
      ).toThrow(ConflictException);
    });

    it('throws BadRequestException when order status is not COMPLETED', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.IN_PROGRESS,
          invoices: [],
          customer_id: 'cust-1',
          site_id: 'site-1',
        }),
      ).toThrow(BadRequestException);
    });

    it('names the order status under its own code when the order is not COMPLETED', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.IN_PROGRESS,
          invoices: [],
          customer_id: 'cust-1',
          site_id: 'site-1',
        }),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'INVOICE_ORDER_NOT_COMPLETED',
            orderStatus: 'IN_PROGRESS',
          }),
        }),
      );
    });

    it('throws ConflictException when tasks are blocked by parts reservations', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.COMPLETED,
          invoices: [],
          customer_id: 'cust-1',
          site_id: 'site-1',
          tasks: [
            {
              line_items: [
                {
                  catalog_item_id: 'catalog-1',
                  part_execution_status:
                    WorkshopPartLineExecutionStatus.PENDING_PICK,
                  parts_reservations: [
                    {
                      status: 'OPEN',
                      quantity: 1,
                      quantity_consumed: 0,
                      quantity_returned: 0,
                      quantity_staged: 0,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'WORKSHOP_ORDER_PARTS_INCOMPLETE',
          }),
        }),
      );
    });

    it('does not block invoicing for free-text PENDING_PICK lines without catalog', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.COMPLETED,
          invoices: [],
          customer_id: 'cust-1',
          site_id: 'site-1',
          tasks: [
            {
              line_items: [
                {
                  catalog_item_id: null,
                  part_execution_status:
                    WorkshopPartLineExecutionStatus.PENDING_PICK,
                  parts_reservations: [],
                },
              ],
            },
          ],
        }),
      ).not.toThrow();
    });

    it('throws BadRequestException when order has no customer', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.COMPLETED,
          invoices: [],
          customer_id: null,
          site_id: 'site-1',
        }),
      ).toThrow(BadRequestException);
    });

    it('throws when order site_id is missing or unpersisted', () => {
      expect(() =>
        assertOrderInvoiceable({
          status: WorkshopOrderStatus.COMPLETED,
          invoices: [],
          customer_id: 'cust-1',
          site_id: null,
        }),
      ).toThrow();
    });

    it('returns orderSiteId when order is valid and invoiceable', () => {
      const siteId = assertOrderInvoiceable({
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [],
        customer_id: 'cust-1',
        site_id: 'site-1',
        tasks: [],
      });
      expect(siteId).toBe('site-1');
    });
  });

  describe('buildDraftInvoiceLinesFromOrder', () => {
    it('answers 422 ESTIMATE_TOTAL_TOO_LARGE instead of overflowing the total columns (AUT-2495)', () => {
      const line = (id: string) => ({
        id,
        description: id,
        quantity: 1,
        unit_price: 6_000_000,
        createdAt: new Date(1_700_000_000_000),
      });

      expect(() =>
        buildDraftInvoiceLinesFromOrder(
          {
            tasks: [{ id: 'task-1', line_items: [line('a'), line('b')] }],
          },
          'tenant-1',
          null,
          AT_LINE_TAX,
        ),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'ESTIMATE_TOTAL_TOO_LARGE',
          }),
        }),
      );
    });

    it('assigns consecutive positions in task order, not by id (AUT-2540)', () => {
      const at = (ms: number) => new Date(1_700_000_000_000 + ms);
      const line = (id: string, ms: number) => ({
        id,
        description: id,
        quantity: 1,
        unit_price: 10,
        createdAt: at(ms),
      });

      const result = buildDraftInvoiceLinesFromOrder(
        {
          tasks: [
            {
              id: 'task-brakes',
              createdAt: at(0),
              line_items: [line('z-check', 1), line('y-pads', 2)],
            },
            {
              id: 'task-oil',
              createdAt: at(10),
              line_items: [line('x-change', 11), line('a-oil', 12)],
            },
          ],
        },
        'tenant-1',
        null,
        AT_LINE_TAX,
      );

      expect(
        result.itemsData.map((item) => [item.description, item.position]),
      ).toEqual([
        ['z-check', 0],
        ['y-pads', 1],
        ['x-change', 2],
        ['a-oil', 3],
      ]);
    });

    it('keeps the lines of one package together and in item order', () => {
      const at = (ms: number) => new Date(1_700_000_000_000 + ms);
      const line = (id: string, group: string | null, ms: number) => ({
        id,
        description: id,
        quantity: 1,
        unit_price: 10,
        package_group_id: group,
        createdAt: at(ms),
      });

      const result = buildDraftInvoiceLinesFromOrder(
        {
          tasks: [
            {
              id: 'task-1',
              line_items: [
                line('a-pkg-second', 'grp-1', 2),
                line('b-manual', null, 0),
                line('c-pkg-first', 'grp-1', 1),
                line('d-pkg-third', 'grp-1', 3),
              ],
            },
          ],
        },
        'tenant-1',
        null,
        AT_LINE_TAX,
      );

      expect(result.lineItems.map((item) => item.description)).toEqual([
        'b-manual',
        'c-pkg-first',
        'a-pkg-second',
        'd-pkg-third',
      ]);
    });

    it('lists lines in capture order even when ids sort differently (AUT-1934)', () => {
      const at = (ms: number) => new Date(1_700_000_000_000 + ms);
      const line = (id: string, description: string, ms: number) => ({
        id,
        description,
        quantity: 1,
        unit_price: 10,
        createdAt: at(ms),
      });

      const result = buildDraftInvoiceLinesFromOrder(
        {
          tasks: [
            {
              id: 'task-1',
              line_items: [
                line('c-id', 'BRK-004', 2),
                line('a-id', 'BRK-003', 0),
                line('b-id', 'BP-1026-HEL', 1),
              ],
            },
          ],
        },
        'tenant-1',
        null,
        AT_LINE_TAX,
      );

      expect(result.lineItems.map((item) => item.description)).toEqual([
        'BRK-003',
        'BP-1026-HEL',
        'BRK-004',
      ]);
    });

    it('throws BadRequestException when order has no line items', () => {
      expect(() =>
        buildDraftInvoiceLinesFromOrder(
          { tasks: [] },
          'tenant-1',
          null,
          AT_LINE_TAX,
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        buildDraftInvoiceLinesFromOrder(
          { tasks: [{ id: 'task-1', line_items: [] }] },
          'tenant-1',
          null,
          AT_LINE_TAX,
        ),
      ).toThrow(BadRequestException);
    });

    it('names an order without lines with its own code (AUT-4066)', () => {
      expect(() =>
        buildDraftInvoiceLinesFromOrder(
          { tasks: [] },
          'tenant-1',
          null,
          AT_LINE_TAX,
        ),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'WORKSHOP_ORDER_NO_BILLABLE_LINES',
          }),
        }),
      );
    });

    it('throws BadRequestException when all line items are CANCELLED', () => {
      expect(() =>
        buildDraftInvoiceLinesFromOrder(
          {
            tasks: [
              {
                id: 'task-cancelled-only',
                line_items: [
                  {
                    id: 'line-cancelled',
                    description: 'Cancelled part',
                    quantity: 1,
                    unit_price: 50,
                    part_execution_status:
                      WorkshopPartLineExecutionStatus.CANCELLED,
                  },
                ],
              },
            ],
          },
          'tenant-1',
          null,
          AT_LINE_TAX,
        ),
      ).toThrow(BadRequestException);
    });

    it('filters out CANCELLED lines and correctly builds invoice items and totals', () => {
      const result = buildDraftInvoiceLinesFromOrder(
        {
          tasks: [
            {
              id: 'task-mixed',
              line_items: [
                {
                  id: 'line-active',
                  description: 'Active Labor',
                  quantity: 2,
                  unit_price: 50,
                  type: 'LABOR',
                  part_execution_status:
                    WorkshopPartLineExecutionStatus.CONSUMED,
                },
                {
                  id: 'line-cancelled-2',
                  description: 'Cancelled Part',
                  quantity: 1,
                  unit_price: 100,
                  part_execution_status:
                    WorkshopPartLineExecutionStatus.CANCELLED,
                },
              ],
            },
          ],
        },
        'tenant-1',
        null,
        AT_LINE_TAX,
      );

      expect(result.lineItems).toHaveLength(1);
      expect(result.itemsData).toHaveLength(1);
      expect(result.itemsData[0].description).toBe('Active Labor');
      expect(result.itemsData[0].revenue_group_name).toBeNull();
      expect(result.totals.subtotal).toEqual(new Prisma.Decimal(100));
      expect(result.totals.totalTax).toEqual(new Prisma.Decimal(20));
      expect(result.totals.totalGross).toEqual(new Prisma.Decimal(120));
    });

    it('includes FEE lines when building invoice items from an order', () => {
      const result = buildDraftInvoiceLinesFromOrder(
        {
          tasks: [
            {
              id: 'task-fee',
              line_items: [
                {
                  id: 'line-fee',
                  description: 'Leihwagen',
                  quantity: 2,
                  unit_price: 30,
                  type: 'FEE',
                },
              ],
            },
          ],
        },
        'tenant-1',
        null,
        AT_LINE_TAX,
      );

      expect(result.lineItems).toHaveLength(1);
      expect(result.itemsData[0].revenue_group_name).toBeNull();
      expect(result.totals.subtotal).toEqual(new Prisma.Decimal(60));
    });
  });

  describe('executeCreateDraftInvoice', () => {
    const mockTx = {
      workshopOrder: {
        findFirst: vi.fn(),
      },
      site: {
        findFirst: vi.fn(),
      },
      invoice: {
        create: vi.fn(),
      },
      financeSettings: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
      workshopEstimate: { findFirst: vi.fn().mockResolvedValue(null) },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };

    const mockPrisma = {
      $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) =>
        cb(mockTx),
      ),
    };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('throws NotFoundException when workshop order does not exist', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue(null);

      await expect(
        executeCreateDraftInvoice(mockPrisma as any, 'tenant-1', 'site-1', {
          workshopOrderId: 'wo-nonexistent',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws 409 WORKSHOP_ORDER_ALREADY_INVOICED when workshop order is already invoiced', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        invoices: [{ id: 'inv-1', invoice_number: 'RE-2026-0001' }],
      });

      await expect(
        executeCreateDraftInvoice(mockPrisma as any, 'tenant-1', 'site-1', {
          workshopOrderId: 'wo-1',
        }),
      ).rejects.toMatchObject({
        response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
      });
    });

    it('throws BadRequestException when order status is not COMPLETED', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        status: WorkshopOrderStatus.IN_PROGRESS,
        invoices: [],
      });

      await expect(
        executeCreateDraftInvoice(mockPrisma as any, 'tenant-1', 'site-1', {
          workshopOrderId: 'wo-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ConflictException when parts reservations block order completion', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [],
        tasks: [
          {
            id: 'task-1',
            line_items: [
              {
                catalog_item_id: 'catalog-1',
                part_execution_status:
                  WorkshopPartLineExecutionStatus.PENDING_PICK,
                parts_reservations: [
                  {
                    status: 'OPEN',
                    quantity: 1,
                    quantity_consumed: 0,
                    quantity_returned: 0,
                    quantity_staged: 0,
                  },
                ],
              },
            ],
          },
        ],
      });

      await expect(
        executeCreateDraftInvoice(mockPrisma as any, 'tenant-1', 'site-1', {
          workshopOrderId: 'wo-1',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws BadRequestException when order has no customer', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [],
        customer_id: null,
        site_id: 'site-1',
        tasks: [
          {
            id: 'task-1',
            line_items: [
              {
                description: 'Labor',
                quantity: new Prisma.Decimal(1),
                unit_price: new Prisma.Decimal(100),
                part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
              },
            ],
          },
        ],
      });

      await expect(
        executeCreateDraftInvoice(mockPrisma as any, 'tenant-1', 'site-1', {
          workshopOrderId: 'wo-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('successfully creates draft invoice within transaction', async () => {
      const order = {
        id: 'wo-1',
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [],
        customer_id: 'cust-1',
        vehicle_id: 'veh-1',
        site_id: 'site-1',
        notes: 'INTERNAL-ONLY-order-note',
        tasks: [
          {
            id: 'task-1',
            line_items: [
              {
                description: 'Oil Change Labor',
                quantity: new Prisma.Decimal(1),
                unit_price: new Prisma.Decimal(80),
                type: 'LABOR',
                part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
              },
            ],
          },
        ],
      };
      mockTx.workshopOrder.findFirst.mockResolvedValue(order);
      mockTx.site.findFirst.mockResolvedValue({
        id: 'site-1',
        legal_entity_id: 'le-1',
      });
      mockTx.invoice.create.mockResolvedValue({
        id: 'inv-created',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        status: InvoiceStatus.DRAFT,
        customer: { id: 'cust-1' },
        vehicle: null,
        workshop_order: { id: 'wo-1' },
        items: [],
      });

      const result = await executeCreateDraftInvoice(
        mockPrisma as any,
        'tenant-1',
        'site-1',
        { workshopOrderId: 'wo-1' },
      );

      expect(mockTx.invoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: 'tenant-1',
            customer_id: 'cust-1',
            workshop_order_id: 'wo-1',
            site_id: 'site-1',
            legal_entity_id: 'le-1',
            status: InvoiceStatus.DRAFT,
            total_net: new Prisma.Decimal(80),
            total_tax: new Prisma.Decimal(16),
            total_gross: new Prisma.Decimal(96),
          }),
        }),
      );
      expect(result.id).toBe('inv-created');
      const createArg = mockTx.invoice.create.mock.calls[0][0];
      expect(JSON.stringify(createArg.data)).not.toContain('INTERNAL-ONLY');
      expect(createArg.data.notes).toBeUndefined();
    });
  });

  describe('loadAndLockWorkshopOrderForInvoice', () => {
    const mockTx = {
      workshopOrder: {
        findFirst: vi.fn(),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('throws NotFoundException when order does not exist', async () => {
      mockTx.workshopOrder.findFirst.mockResolvedValue(null);

      await expect(
        loadAndLockWorkshopOrderForInvoice(
          mockTx as any,
          'tenant-1',
          'site-1',
          'wo-missing',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns unlocked order when order has no tasks', async () => {
      const order = { id: 'wo-1', tasks: [] };
      mockTx.workshopOrder.findFirst.mockResolvedValue(order);

      const result = await loadAndLockWorkshopOrderForInvoice(
        mockTx as any,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      expect(mockTx.$queryRaw).not.toHaveBeenCalled();
      expect(result).toBe(order);
    });

    it('locks tasks with FOR UPDATE and returns reloaded order when tasks exist', async () => {
      const initialOrder = {
        id: 'wo-1',
        tasks: [{ id: 'task-b' }, { id: 'task-a' }],
      };
      const lockedOrder = {
        id: 'wo-1',
        tasks: [{ id: 'task-b' }, { id: 'task-a' }],
        reloaded: true,
      };

      mockTx.workshopOrder.findFirst
        .mockResolvedValueOnce(initialOrder)
        .mockResolvedValueOnce(lockedOrder);

      const result = await loadAndLockWorkshopOrderForInvoice(
        mockTx as any,
        'tenant-1',
        'site-1',
        'wo-1',
      );

      expect(mockTx.$queryRaw).toHaveBeenCalled();
      expect(result).toBe(lockedOrder);
    });
  });

  describe('persistDraftInvoice', () => {
    const mockTx = {
      site: {
        findFirst: vi.fn(),
      },
      invoice: {
        create: vi.fn(),
      },
    };

    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('throws NotFoundException when site is not found', async () => {
      mockTx.site.findFirst.mockResolvedValue(null);

      await expect(
        persistDraftInvoice(mockTx as any, {
          order: { id: 'wo-1', customer_id: 'cust-1' },
          itemsData: [],
          totals: {
            subtotal: new Prisma.Decimal(0),
            taxTotal: new Prisma.Decimal(0),
            total: new Prisma.Decimal(0),
            totalNet: new Prisma.Decimal(0),
            totalTax: new Prisma.Decimal(0),
            totalGross: new Prisma.Decimal(0),
          },
          tenantId: 'tenant-1',
          orderSiteId: 'site-missing',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('AUT-2541: split invoice to a third party never carries the order note', async () => {
      mockTx.site.findFirst.mockResolvedValue({
        id: 'site-1',
        legal_entity_id: 'le-1',
      });
      mockTx.invoice.create.mockResolvedValue({ id: 'inv-split' });

      await persistDraftInvoice(mockTx as any, {
        order: {
          id: 'wo-1',
          customer_id: 'cust-1',
          notes: 'INTERNAL-ONLY-online-booking-text',
        } as any,
        itemsData: [],
        totals: {
          subtotal: new Prisma.Decimal(0),
          taxTotal: new Prisma.Decimal(0),
          total: new Prisma.Decimal(0),
          totalNet: new Prisma.Decimal(0),
          totalTax: new Prisma.Decimal(0),
          totalGross: new Prisma.Decimal(0),
        },
        tenantId: 'tenant-1',
        orderSiteId: 'site-1',
        split: {
          costBearer: 'WARRANTY',
          payerCustomerId: 'payer-1',
          claimGroup: null,
        },
      });

      const data = mockTx.invoice.create.mock.calls[0][0].data;
      expect(JSON.stringify(data)).not.toContain('INTERNAL-ONLY');
      expect(data.notes).toBeUndefined();
    });

    it('maps Prisma P2002 to 409 WORKSHOP_ORDER_ALREADY_INVOICED', async () => {
      mockTx.site.findFirst.mockResolvedValue({
        id: 'site-1',
        legal_entity_id: 'le-1',
      });
      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        { code: 'P2002', clientVersion: '7.0.0' },
      );
      mockTx.invoice.create.mockRejectedValue(p2002Error);

      await expect(
        persistDraftInvoice(mockTx as any, {
          order: { id: 'wo-1', customer_id: 'cust-1' },
          itemsData: [],
          totals: {
            subtotal: new Prisma.Decimal(0),
            taxTotal: new Prisma.Decimal(0),
            total: new Prisma.Decimal(0),
            totalNet: new Prisma.Decimal(0),
            totalTax: new Prisma.Decimal(0),
            totalGross: new Prisma.Decimal(0),
          },
          tenantId: 'tenant-1',
          orderSiteId: 'site-1',
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
      });
    });
  });
});

describe('buildDraftInvoiceLineItem with a fixed price (AUT-4352)', () => {
  const source = {
    description: 'Emissions test',
    quantity: 1,
    unit_price: 49,
    tax_rate: 20,
  };

  it('invoices the fixed price and keeps the flag', () => {
    const line = buildDraftInvoiceLineItem(
      { ...source, is_fixed_price: true },
      0,
    );
    expect(line.is_fixed_price).toBe(true);
    expect((line.line_total as Prisma.Decimal).toString()).toBe('49');
    expect(buildDraftInvoiceLineItem(source, 0)).not.toHaveProperty(
      'is_fixed_price',
    );
  });
});
