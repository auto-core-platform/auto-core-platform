import {
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  aggregatePoItemTotals,
  calculateLineAmounts,
  validatePoItemsAvailability,
  PoItemWithOrderVendor,
} from './purchase-invoice.helpers.js';

describe('purchase-invoice.helpers', () => {
  describe('aggregatePoItemTotals', () => {
    it('should correctly aggregate quantities for lines with purchaseOrderItemId', () => {
      const lines = [
        { purchaseOrderItemId: 'poi-1', quantity: 2 },
        { purchaseOrderItemId: 'poi-2', quantity: 5 },
        { purchaseOrderItemId: 'poi-1', quantity: 3 },
        { purchaseOrderItemId: undefined, quantity: 10 },
      ];

      const totals = aggregatePoItemTotals(lines);

      expect(totals.get('poi-1')).toBe(5);
      expect(totals.get('poi-2')).toBe(5);
      expect(totals.size).toBe(2);
    });

    it.each([-2, 0])(
      'rejects quantity %s on a line with purchaseOrderItemId (PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE)',
      (quantity) => {
        expect.assertions(2);
        try {
          aggregatePoItemTotals([{ purchaseOrderItemId: 'poi-1', quantity }]);
        } catch (e) {
          expect(e).toBeInstanceOf(BadRequestException);
          expect((e as BadRequestException).getResponse()).toMatchObject({
            code: 'PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE',
          });
        }
      },
    );

    it('should return empty map when no lines have purchaseOrderItemId', () => {
      const lines = [
        { quantity: 2 },
        { description: 'Ad-hoc expense', quantity: 5 },
      ];

      const totals = aggregatePoItemTotals(lines);
      expect(totals.size).toBe(0);
    });
  });

  describe('calculateLineAmounts caps (AUT-1543)', () => {
    const line = (quantity: number, unitPrice: number) => ({
      description: 'x',
      quantity,
      unitPrice,
    });
    const codeOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as { getResponse: () => { code: string } }).getResponse()
          .code;
      }
      return null;
    };

    it.each([
      ['quantity', [line(100000000, 1)], 'PURCHASE_INVOICE_QTY_TOO_LARGE'],
      [
        'negative quantity',
        [line(-100000000, 1)],
        'PURCHASE_INVOICE_QTY_TOO_LARGE',
      ],
      [
        'unit price',
        [line(1, 100000)],
        'PURCHASE_INVOICE_UNIT_PRICE_TOO_LARGE',
      ],
      [
        'negative unit price',
        [line(1, -100000)],
        'PURCHASE_INVOICE_UNIT_PRICE_TOO_LARGE',
      ],
      ['line total', [line(99999, 99999)], 'PURCHASE_INVOICE_TOTAL_TOO_LARGE'],
      [
        'negative line total',
        [line(-99999, 99999)],
        'PURCHASE_INVOICE_TOTAL_TOO_LARGE',
      ],
      [
        'invoice total',
        Array.from({ length: 9 }, () => line(99999, 9000)),
        'PURCHASE_INVOICE_TOTAL_TOO_LARGE',
      ],
    ])('rejects a too large %s with a 400 code', (_name, items, code) => {
      expect(codeOf(() => calculateLineAmounts(items, 't'))).toBe(code);
    });

    it('accepts quantity and price at their limits', () => {
      expect(() => calculateLineAmounts([line(99999, 800)], 't')).not.toThrow();
      expect(() =>
        calculateLineAmounts([line(1, 99999.99)], 't'),
      ).not.toThrow();
      expect(() =>
        calculateLineAmounts([line(99999, 0.01)], 't'),
      ).not.toThrow();
    });
  });

  describe('calculateLineAmounts', () => {
    it('should compute net, tax, and line total with default 20% tax rate', () => {
      const lines = [
        {
          description: 'Line 1',
          quantity: 2,
          unitPrice: 50,
          purchaseOrderItemId: 'poi-1',
        },
      ];

      const result = calculateLineAmounts(lines, 'tenant-1');

      expect(result.totalAmount).toBe(120); // 100 net + 20 tax
      expect(result.linesData).toEqual([
        {
          tenant_id: 'tenant-1',
          purchase_order_item_id: 'poi-1',
          description: 'Line 1',
          quantity: 2,
          unit_price: 50,
          tax_rate: 20,
          tax_code: 'DOMESTIC',
          line_total: 120,
        },
      ]);
    });

    it('should compute net, tax, and line total with custom tax rate', () => {
      const lines = [
        {
          description: 'Custom Tax Line',
          quantity: 10,
          unitPrice: 10,
          taxRate: 10,
        },
      ];

      const result = calculateLineAmounts(lines, 'tenant-1');

      expect(result.totalAmount).toBe(110); // 100 net + 10 tax
      expect(result.linesData[0].tax_rate).toBe(10);
      expect(result.linesData[0].line_total).toBe(110);
    });

    it('should handle multiple lines and sum totalAmount', () => {
      const lines = [
        { description: 'A', quantity: 1, unitPrice: 100, taxRate: 0 },
        { description: 'B', quantity: 2, unitPrice: 200, taxRate: 20 },
      ];

      const result = calculateLineAmounts(lines, 'tenant-1');

      // Line A: 100 net, 0 tax = 100
      // Line B: 400 net, 80 tax = 480
      expect(result.totalAmount).toBe(580);
      expect(result.linesData).toHaveLength(2);
    });
  });

  describe('calculateLineAmounts tax validation (AUT-1536)', () => {
    it.each([0, 10, 13, 20])('accepts allowed rate %s', (taxRate) => {
      const { linesData } = calculateLineAmounts(
        [{ description: 'A', quantity: 1, unitPrice: 100, taxRate }],
        'tenant-1',
      );
      expect(linesData[0].tax_rate).toBe(taxRate);
    });

    it.each([2, 7, 19, 100, -1])('rejects rate %s with a code', (taxRate) => {
      try {
        calculateLineAmounts(
          [{ description: 'A', quantity: 1, unitPrice: 100, taxRate }],
          'tenant-1',
        );
        throw new Error('expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
        });
      }
    });

    it('keeps the tax code on the line', () => {
      const { linesData } = calculateLineAmounts(
        [
          {
            description: 'A',
            quantity: 1,
            unitPrice: 100,
            taxRate: 0,
            taxCode: 'REVERSE_CHARGE',
          },
        ],
        'tenant-1',
      );
      expect(linesData[0].tax_code).toBe('REVERSE_CHARGE');
    });
  });

  describe('calculateLineAmounts tax code rule (AUT-2570)', () => {
    const codes = [
      'DOMESTIC',
      'INTRA_COMMUNITY',
      'REVERSE_CHARGE',
      'THIRD_COUNTRY',
    ] as const;
    const cents = (n: number) => Math.round(n * 100);

    const line = (taxCode: (typeof codes)[number], taxRate: number) => [
      { description: 'A', quantity: 1, unitPrice: 100, taxRate, taxCode },
    ];
    const rejected = codes
      .filter((code) => code !== 'DOMESTIC')
      .flatMap((code) => [10, 13, 20].map((rate) => [code, rate] as const));
    const accepted = [
      ...codes.map((code) => [code, 0] as const),
      ...[10, 13, 20].map((rate) => ['DOMESTIC', rate] as const),
    ];

    it.each(rejected)(
      '%s rejects rate %s with a field issue',
      (taxCode, rate) => {
        let thrown: unknown;
        try {
          calculateLineAmounts(line(taxCode, rate), 't');
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(BadRequestException);
        expect((thrown as BadRequestException).getResponse()).toMatchObject({
          code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
          field_issues: [
            {
              field: 'items[0].taxRate',
              code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
            },
          ],
        });
      },
    );

    it.each(accepted)('%s accepts rate %s', (taxCode, rate) => {
      const { linesData, totalAmount } = calculateLineAmounts(
        line(taxCode, rate),
        't',
      );
      expect(cents(totalAmount)).toBe(cents(100 + rate));
      expect(linesData[0].tax_code).toBe(taxCode);
    });

    it.each(codes)('defaults a missing rate for %s', (taxCode) => {
      const { linesData, totalAmount } = calculateLineAmounts(
        [{ description: 'A', quantity: 1, unitPrice: 100, taxCode }],
        't',
      );
      const expected = taxCode === 'DOMESTIC' ? 20 : 0;
      expect(linesData[0].tax_rate).toBe(expected);
      expect(cents(totalAmount)).toBe(cents(100 + expected));
    });

    it('defaults to DOMESTIC with 20 % without code and rate', () => {
      const { linesData, totalAmount } = calculateLineAmounts(
        [{ description: 'A', quantity: 1, unitPrice: 100 }],
        't',
      );
      expect(linesData[0].tax_code).toBe('DOMESTIC');
      expect(cents(totalAmount)).toBe(12000);
    });
  });

  describe('validatePoItemsAvailability', () => {
    const mockPoItemsById = new Map<string, PoItemWithOrderVendor>([
      [
        'poi-1',
        {
          id: 'poi-1',
          quantity_received: 10,
          quantity_invoiced: 4,
          purchase_order: { vendor_id: 'vendor-1' },
        },
      ],
      [
        'poi-2',
        {
          id: 'poi-2',
          quantity_received: 5,
          quantity_invoiced: 0,
          purchase_order: { vendor_id: 'vendor-2' },
        },
      ],
    ]);

    it('should pass when requested quantity is within pending amount and vendor matches', () => {
      const requested = new Map<string, number>([['poi-1', 6]]); // 10 - 4 = 6 pending

      expect(() => {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1');
      }).not.toThrow();
    });

    it('should throw NotFoundException if a PO item is not found in the map', () => {
      const requested = new Map<string, number>([['poi-unknown', 1]]);

      expect(() => {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1');
      }).toThrow(NotFoundException);
    });

    it('should throw 404 without the IDs if PO item vendor does not match invoice vendor', () => {
      expect.assertions(2);
      const requested = new Map<string, number>([['poi-2', 1]]);

      expect(() => {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1'); // belongs to vendor-2
      }).toThrow(NotFoundException);
      try {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1');
      } catch (e) {
        expect(JSON.stringify((e as NotFoundException).getResponse())).not.toMatch(
          /poi-2|vendor-1|vendor-2/,
        );
      }
    });

    it('should throw 422 PURCHASE_INVOICE_QTY_EXCEEDS_PENDING with params if requested quantity exceeds pending quantity', () => {
      expect.assertions(3);
      const requested = new Map<string, number>([['poi-1', 7]]); // only 6 pending

      expect(() => {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1');
      }).toThrow(UnprocessableEntityException);
      try {
        validatePoItemsAvailability(mockPoItemsById, requested, 'vendor-1');
      } catch (e) {
        expect(
          (e as UnprocessableEntityException).getResponse(),
        ).toMatchObject({
          code: 'PURCHASE_INVOICE_QTY_EXCEEDS_PENDING',
          requested: '7',
          pending: '6',
        });
        expect(JSON.stringify((e as UnprocessableEntityException).getResponse())).not.toContain('poi-1');
      }
    });

    it('should compare decimal pending quantities without Number() precision loss', () => {
      const decimalPoItems = new Map<string, PoItemWithOrderVendor>([
        [
          'poi-decimal',
          {
            id: 'poi-decimal',
            quantity_received: new Prisma.Decimal('1.3'),
            quantity_invoiced: new Prisma.Decimal('0.1'),
            purchase_order: { vendor_id: 'vendor-1' },
          },
        ],
      ]);
      const withinPending = new Map<string, number>([['poi-decimal', 1.2]]);
      const exceedsPending = new Map<string, number>([['poi-decimal', 1.2001]]);

      expect(() => {
        validatePoItemsAvailability(decimalPoItems, withinPending, 'vendor-1');
      }).not.toThrow();

      expect(() => {
        validatePoItemsAvailability(decimalPoItems, exceedsPending, 'vendor-1');
      }).toThrow(UnprocessableEntityException);
    });
  });
});
