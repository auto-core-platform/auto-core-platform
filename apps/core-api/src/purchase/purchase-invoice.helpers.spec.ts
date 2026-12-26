import {
  NotFoundException,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LegalEntityCountry, Prisma } from '@prisma/client';
import { readFileSync } from 'node:fs';
import {
  aggregatePoItemTotals,
  assertPurchaseInvoiceInput,
  calculateLineAmounts as calculateLineAmountsWithPolicy,
  carryOverExportTaxRates,
  purchaseTaxPolicyForCountry,
  resolvePurchaseTaxPolicy,
  sumLineTotals,
  validatePoItemsAvailability,
  PoItemWithOrderVendor,
} from './purchase-invoice.helpers.js';

const AT_POLICY = purchaseTaxPolicyForCountry(LegalEntityCountry.AT);
const DE_POLICY = purchaseTaxPolicyForCountry(LegalEntityCountry.DE);
const calculateLineAmounts = (
  items: Parameters<typeof calculateLineAmountsWithPolicy>[0],
  tenantId: string,
) => calculateLineAmountsWithPolicy(items, tenantId, AT_POLICY);

describe('purchase-invoice.helpers', () => {
  describe('purchase tax policy per country (AUT-2883)', () => {
    it('AT: 20, 13, 10, 0 with 20 as standard rate', () => {
      expect(AT_POLICY).toEqual({
        country: 'AT',
        allowedRates: [20, 13, 10, 0],
        defaultRate: 20,
      });
    });

    it('DE: 19, 7, 0 with 19 as standard rate', () => {
      expect(DE_POLICY).toEqual({
        country: 'DE',
        allowedRates: [19, 7, 0],
        defaultRate: 19,
      });
    });

    it.each([19, 7, 0])('DE accepts rate %s', (taxRate) => {
      const { linesData } = calculateLineAmountsWithPolicy(
        [{ description: 'A', quantity: 1, unitPrice: 100, taxRate }],
        'tenant-1',
        DE_POLICY,
      );
      expect(linesData[0].tax_rate).toBe(taxRate);
    });

    it('DE books 19 % on 100 as 119.00', () => {
      const { totalAmount } = calculateLineAmountsWithPolicy(
        [{ description: 'A', quantity: 1, unitPrice: 100, taxRate: 19 }],
        'tenant-1',
        DE_POLICY,
      );
      expect(totalAmount.toFixed(2)).toBe('119.00');
    });

    it('DE uses 19 for a domestic line without a rate', () => {
      const { linesData } = calculateLineAmountsWithPolicy(
        [{ description: 'A', quantity: 1, unitPrice: 100 }],
        'tenant-1',
        DE_POLICY,
      );
      expect(linesData[0].tax_rate).toBe(19);
    });

    it.each([20, 13, 10])(
      'DE rejects Austrian rate %s and names 19, 7, 0',
      (taxRate) => {
        try {
          calculateLineAmountsWithPolicy(
            [{ description: 'A', quantity: 1, unitPrice: 100, taxRate }],
            'tenant-1',
            DE_POLICY,
          );
          throw new Error('expected rejection');
        } catch (error) {
          expect((error as BadRequestException).getResponse()).toMatchObject({
            code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
            rates: '19, 7, 0',
          });
        }
      },
    );

    it.each([19, 7])(
      'AT rejects German rate %s and names 20, 13, 10, 0',
      (taxRate) => {
        try {
          calculateLineAmounts(
            [{ description: 'A', quantity: 1, unitPrice: 100, taxRate }],
            'tenant-1',
          );
          throw new Error('expected rejection');
        } catch (error) {
          expect((error as BadRequestException).getResponse()).toMatchObject({
            code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
            rates: '20, 13, 10, 0',
          });
        }
      },
    );

    it('resolves the country from the site of the given tenant only', async () => {
      const findFirst = jest
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'DE' } });
      const policy = await resolvePurchaseTaxPolicy(
        { site: { findFirst } } as never,
        'tenant-1',
        'site-1',
      );
      expect(policy.country).toBe('DE');
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'site-1', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('404 when the site is not in the tenant', async () => {
      await expect(
        resolvePurchaseTaxPolicy(
          { site: { findFirst: jest.fn().mockResolvedValue(null) } } as never,
          'tenant-1',
          'site-x',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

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

      expect(result.totalAmount.toNumber()).toBe(120); // 100 net + 20 tax
      expect(result.linesData).toEqual([
        {
          tenant_id: 'tenant-1',
          purchase_order_item_id: 'poi-1',
          description: 'Line 1',
          quantity: 2,
          unit_price: 50,
          tax_rate: 20,
          tax_code: 'DOMESTIC',
          export_tax_rate: null,
          line_total: expect.anything(),
        },
      ]);
      expect(result.linesData[0].line_total.toNumber()).toBe(120);
    });

    it('defaults export_tax_rate to 19 for DE IG/RC lines, allows 7, and keeps null for AT or domestic/third-country (AUT-2885)', () => {
      const deResult = calculateLineAmountsWithPolicy(
        [
          {
            description: 'IG 19 default',
            quantity: 1,
            unitPrice: 100,
            taxCode: 'INTRA_COMMUNITY',
          },
          {
            description: 'RC 7 explicit',
            quantity: 1,
            unitPrice: 50,
            taxCode: 'REVERSE_CHARGE',
            exportTaxRate: 7,
          },
          {
            description: 'Drittland',
            quantity: 1,
            unitPrice: 40,
            taxCode: 'THIRD_COUNTRY',
          },
        ],
        'tenant-1',
        DE_POLICY,
      );
      expect(
        deResult.linesData.map((l) => [l.tax_rate, l.export_tax_rate]),
      ).toEqual([
        [0, 19],
        [0, 7],
        [0, null],
      ]);

      const atResult = calculateLineAmountsWithPolicy(
        [
          {
            description: 'AT IG',
            quantity: 1,
            unitPrice: 100,
            taxCode: 'INTRA_COMMUNITY',
          },
          {
            // The web form sends 19 with every IG/RC line, also for AT.
            description: 'AT RC with a sent reference rate',
            quantity: 1,
            unitPrice: 100,
            taxCode: 'REVERSE_CHARGE',
            exportTaxRate: 19,
          },
        ],
        'tenant-1',
        AT_POLICY,
      );
      expect(atResult.linesData.map((l) => l.export_tax_rate)).toEqual([
        null,
        null,
      ]);
    });

    it('rejects exportTaxRate other than 19 or 7 on IG/RC lines (AUT-2885)', () => {
      expect(() =>
        calculateLineAmountsWithPolicy(
          [
            {
              description: 'IG invalid rate',
              quantity: 1,
              unitPrice: 100,
              taxCode: 'INTRA_COMMUNITY',
              exportTaxRate: 20,
            },
          ],
          'tenant-1',
          DE_POLICY,
        ),
      ).toThrow();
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

      expect(result.totalAmount.toNumber()).toBe(110); // 100 net + 10 tax
      expect(result.linesData[0].tax_rate).toBe(10);
      expect(result.linesData[0].line_total.toNumber()).toBe(110);
    });

    it('should handle multiple lines and sum totalAmount', () => {
      const lines = [
        { description: 'A', quantity: 1, unitPrice: 100, taxRate: 0 },
        { description: 'B', quantity: 2, unitPrice: 200, taxRate: 20 },
      ];

      const result = calculateLineAmounts(lines, 'tenant-1');

      // Line A: 100 net, 0 tax = 100
      // Line B: 400 net, 80 tax = 480
      expect(result.totalAmount.toNumber()).toBe(580);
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
      expect(cents(totalAmount.toNumber())).toBe(cents(100 + rate));
      expect(linesData[0].tax_code).toBe(taxCode);
    });

    it.each(codes)('defaults a missing rate for %s', (taxCode) => {
      const { linesData, totalAmount } = calculateLineAmounts(
        [{ description: 'A', quantity: 1, unitPrice: 100, taxCode }],
        't',
      );
      const expected = taxCode === 'DOMESTIC' ? 20 : 0;
      expect(linesData[0].tax_rate).toBe(expected);
      expect(cents(totalAmount.toNumber())).toBe(cents(100 + expected));
    });

    it('defaults to DOMESTIC with 20 % without code and rate', () => {
      const { linesData, totalAmount } = calculateLineAmounts(
        [{ description: 'A', quantity: 1, unitPrice: 100 }],
        't',
      );
      expect(linesData[0].tax_code).toBe('DOMESTIC');
      expect(cents(totalAmount.toNumber())).toBe(12000);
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
        expect(
          JSON.stringify((e as NotFoundException).getResponse()),
        ).not.toMatch(/poi-2|vendor-1|vendor-2/);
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
        expect((e as UnprocessableEntityException).getResponse()).toMatchObject(
          {
            code: 'PURCHASE_INVOICE_QTY_EXCEEDS_PENDING',
            requested: '7',
            pending: '6',
          },
        );
        expect(
          JSON.stringify((e as UnprocessableEntityException).getResponse()),
        ).not.toContain('poi-1');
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

  describe('one calculation: lines rounded, total = sum of lines (AUT-2571)', () => {
    const codeOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as { getResponse: () => { code: string } }).getResponse()
          .code;
      }
      return null;
    };
    const item = (quantity: number, unitPrice: number, taxRate = 20) => ({
      description: 'x',
      quantity,
      unitPrice,
      taxRate,
    });

    it('3 x 0.29 at 20 % gives lines 0.35 and total 1.05', () => {
      const { linesData, totalAmount } = calculateLineAmounts(
        [item(1, 0.29), item(1, 0.29), item(1, 0.29)],
        't',
      );
      expect(linesData.map((l) => l.line_total.toFixed(2))).toEqual([
        '0.35',
        '0.35',
        '0.35',
      ]);
      expect(totalAmount.toFixed(2)).toBe('1.05');
    });

    it('33.33 at 10 %, 13 %, 0 % gives total 107.65', () => {
      const { totalAmount } = calculateLineAmounts(
        [item(1, 33.33, 10), item(1, 33.33, 13), item(1, 33.33, 0)],
        't',
      );
      expect(totalAmount.toFixed(2)).toBe('107.65');
    });

    it.each([
      [
        'unit price 1.005',
        item(3, 1.005),
        'PURCHASE_INVOICE_UNIT_PRICE_TOO_MANY_DECIMALS',
      ],
      [
        'quantity 1.0005',
        item(1.0005, 10),
        'PURCHASE_INVOICE_QUANTITY_TOO_MANY_DECIMALS',
      ],
    ])('rejects %s instead of rounding silently', (_n, line, code) => {
      expect(codeOf(() => calculateLineAmounts([line], 't'))).toBe(code);
    });

    it('accepts 3 decimals of quantity and 2 of price', () => {
      const { totalAmount } = calculateLineAmounts([item(1.005, 10, 0)], 't');
      expect(totalAmount.toFixed(2)).toBe('10.05');
    });

    it.each([
      ['sum -36', [item(2, 10, 0), item(-5, 10, 0)].concat([item(-3, 2, 0)])],
      ['sum 0', [item(1, 10, 0), item(-1, 10, 0)]],
    ])('rejects %s with PURCHASE_INVOICE_TOTAL_NOT_POSITIVE', (_n, items) => {
      expect(codeOf(() => calculateLineAmounts(items, 't'))).toBe(
        'PURCHASE_INVOICE_TOTAL_NOT_POSITIVE',
      );
    });

    it('accepts the smallest positive sum 0.01 and a negative line with a positive sum', () => {
      expect(
        calculateLineAmounts([item(1, 0.01, 0)], 't').totalAmount.toFixed(2),
      ).toBe('0.01');
      expect(
        calculateLineAmounts(
          [item(2, 10, 0), item(-5, 1, 0)],
          't',
        ).totalAmount.toFixed(2),
      ).toBe('15.00');
    });

    it('rejects a line with quantity 0', () => {
      expect(
        codeOf(() =>
          assertPurchaseInvoiceInput({
            vendorInvoiceNumber: 'A',
            invoiceDate: '2026-01-01',
            dueDate: '2026-01-02',
            items: [{ description: 'x', quantity: 0, unitPrice: 10 }],
          }),
        ),
      ).toBe('PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE');
    });

    it('property: total equals the sum of line totals for random lines', () => {
      let seed = 42;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const rates = [0, 10, 13, 20];
      for (let run = 0; run < 300; run++) {
        const items = Array.from({ length: 1 + Math.floor(rand() * 6) }, () =>
          item(
            Math.round((0.001 + rand() * 50) * 1000) / 1000,
            Math.round((0.01 + rand() * 500) * 100) / 100,
            rates[Math.floor(rand() * rates.length)],
          ),
        );
        const { linesData, totalAmount } = calculateLineAmounts(items, 't');
        expect(totalAmount.equals(sumLineTotals(linesData))).toBe(true);
        expect(totalAmount.decimalPlaces()).toBeLessThanOrEqual(2);
      }
    });

    it('does no float money sums in the helper (static check)', () => {
      const source = readFileSync(
        new URL('./purchase-invoice.helpers.ts', import.meta.url),
        'utf8',
      );
      expect(source).not.toMatch(/totalAmount\s*\+=/);
      expect(source).not.toMatch(/lineNet\s*\*\s*\(/);
    });
  });
});

describe('carryOverExportTaxRates (AUT-2885)', () => {
  const stored = [
    {
      purchase_order_item_id: null,
      description: 'EU part',
      export_tax_rate: new Prisma.Decimal(7),
    },
  ];
  const item = { description: 'EU part', quantity: 2, unitPrice: 10 };

  it('keeps the stored 7 when the update omits exportTaxRate', () => {
    expect(carryOverExportTaxRates([item], stored)[0].exportTaxRate).toBe(7);
  });

  it('lets a sent rate win and leaves unknown lines alone', () => {
    expect(
      carryOverExportTaxRates([{ ...item, exportTaxRate: 19 }], stored)[0]
        .exportTaxRate,
    ).toBe(19);
    expect(
      carryOverExportTaxRates([{ ...item, description: 'Other' }], stored)[0]
        .exportTaxRate,
    ).toBeUndefined();
  });

  const duplicate = (rate: number | null) => ({
    ...stored[0],
    export_tax_rate: rate === null ? null : new Prisma.Decimal(rate),
  });

  it.each([
    ['19 loaded first', [19, 7]],
    ['7 loaded first', [7, 19]],
    ['one without a rate', [7, null]],
  ])(
    'carries nothing over for duplicates with different rates (%s), even after one is deleted',
    (_name, rates) => {
      const lines = rates.map(duplicate);
      expect(
        carryOverExportTaxRates([item], lines)[0].exportTaxRate,
      ).toBeUndefined();
      expect(
        carryOverExportTaxRates([item, item], lines).map(
          (line) => line.exportTaxRate,
        ),
      ).toEqual([undefined, undefined]);
    },
  );

  it('keeps the rate of duplicates that all agree, whatever was deleted or reordered', () => {
    const other = { ...stored[0], description: 'Other' };
    const lines = [
      duplicate(7),
      { ...other, export_tax_rate: null },
      duplicate(7),
    ];
    expect(
      carryOverExportTaxRates(
        [{ ...item, description: 'Other' }, item],
        lines,
      ).map((line) => line.exportTaxRate),
    ).toEqual([undefined, 7]);
  });
});
