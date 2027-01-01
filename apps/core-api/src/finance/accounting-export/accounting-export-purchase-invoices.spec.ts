import {
  Prisma,
  PurchaseCostType,
  PurchaseInvoiceStatus,
  PurchaseTaxCode,
} from '@prisma/client';
import { DEFAULT_RZL_FORMAT_VERSION } from '../accounting-profile/accounting-profile.codes.js';
import { serializeDatevBuchungsstapel } from './datev-serializer.js';
import { serializeRzlFibuImport } from './rzl-fibu-import.serializer.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  allocationRulesForProfile,
  buildRzlAllocationRules,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import {
  loadAccountingExportCandidates,
  loadTenantOwnershipBlockers,
} from './accounting-export-candidates.js';
import {
  isLeftOutOfExport,
  summarizeLeftOut,
} from './accounting-export-left-out.js';
import { listAccountingExportSites } from './accounting-export-scope.js';
import {
  buildPurchaseInvoiceCandidate,
  collectBlockersForPurchaseInvoice,
  resolvePurchaseInvoiceOwner,
  type ExportPurchaseInvoice,
} from './accounting-export-purchase-invoices.js';
import {
  assertExportGeneratable,
  planAccountingExport,
} from './accounting-export-plan.js';
import { DEFAULT_DE_PROFILE_CODE } from '../accounting-profile/accounting-profile.codes.js';
import type { ValidatedExportContext } from './accounting-export-context.js';
import {
  accountingExportDocumentHref,
  buildAccountingExportReadiness,
} from './accounting-export-readiness.js';

const D = (value: string) => new Prisma.Decimal(value);
const RULES = allocationRulesForProfile(null, {
  purchaseExpenseAccount: '3400',
});
const RZL_RULES = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
  purchaseExpenseAccount: '3400',
  rzl: { firmNumber: '1', steuercodes: { vat20: '1' } },
});

function line(
  id: string,
  rate: string,
  net: string,
  siteOrder: {
    site_id: string | null;
    site: { legal_entity_id: string } | null;
  } | null = null,
  taxCode: PurchaseTaxCode = PurchaseTaxCode.DOMESTIC,
) {
  const gross = D(net).mul(D(rate).div(100).plus(1)).toFixed(2);
  return {
    id,
    quantity: D('1'),
    unit_price: D(net),
    tax_rate: D(rate),
    tax_code: taxCode,
    line_total: D(gross),
    purchase_order_item: siteOrder ? { purchase_order: siteOrder } : null,
  };
}

function bill(
  overrides: Partial<ExportPurchaseInvoice> = {},
): ExportPurchaseInvoice {
  return {
    id: 'pi-1',
    vendor_invoice_number: 'LR-2026-001',
    invoice_date: new Date('2026-03-10T00:00:00.000Z'),
    total_amount: D('119.00'),
    legal_entity_id: null,
    vendor: { id: 'ven-1', name: 'Teile GmbH', account_number: '70001' },
    lines: [line('l-1', '19', '100.00')],
    ...overrides,
  };
}

describe('AUT-2900: booking text of a bill keeps the whole vendor number', () => {
  const bookingText = (number: string, taxCode: PurchaseTaxCode) =>
    buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          vendor_invoice_number: number,
          lines: [
            {
              ...line('l-1', taxCode === 'DOMESTIC' ? '19' : '0', '100.00'),
              tax_code: taxCode,
              export_tax_rate: D('19'),
            },
          ],
        }),
        legalEntityId: 'le-1',
        siteId: 'site-1',
      },
      RULES,
    ).rows[0].bookingText;

  it('keeps the ER prefix while the number fits next to it', () => {
    const number = '1'.repeat(57);
    expect(bookingText(number, PurchaseTaxCode.DOMESTIC)).toBe(`ER ${number}`);
  });

  it('drops the prefix, not the end of a 60-character number', () => {
    const number = '1'.repeat(59) + '2';
    expect(bookingText(number, PurchaseTaxCode.DOMESTIC)).toBe(number);
  });

  it('keeps the tax code marker within 60 characters', () => {
    const number = '1'.repeat(56) + '2';
    expect(bookingText(number, PurchaseTaxCode.REVERSE_CHARGE)).toBe(
      `${number} RC`,
    );
  });
});

describe('AUT-1541: incoming bills in the accounting export', () => {
  it('books a bill as one credit row per VAT rate: creditor against expense account with input-tax key', () => {
    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          lines: [
            line('l-1', '19', '100.00'),
            line('l-2', '19', '50.00'),
            line('l-3', '7', '10.00'),
          ],
        }),
        legalEntityId: 'le-1',
        siteId: 'site-1',
      },
      RULES,
    );

    expect(candidate.blockers).toEqual([]);
    expect(
      candidate.rows.map((row) => [
        row.polarity,
        row.debtorAccount,
        row.revenueAccount,
        row.taxRate,
        row.net,
        row.tax,
        row.gross,
        row.buKey,
        row.documentNumber,
      ]),
    ).toEqual([
      [
        'H',
        '70001',
        '3400',
        '7.00',
        '10.00',
        '0.70',
        '10.70',
        '8',
        'LR-2026-001',
      ],
      [
        'H',
        '70001',
        '3400',
        '19.00',
        '150.00',
        '28.50',
        '178.50',
        '9',
        'LR-2026-001',
      ],
    ]);
    expect(candidate.kind).toBe('PURCHASE_INVOICE');
    expect(candidate.date).toBe('2026-03-10');
    expect(candidate.partyName).toBe('Teile GmbH');
  });

  it('books a counter-entry bill as a Soll (debit) row with positive amounts and positive grossTotal (AUT-2878)', () => {
    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          vendor_invoice_number: 'STORNO-LR-2026-001',
          total_amount: D('-119.00'),
          lines: [
            {
              id: 'l-rev-1',
              quantity: D('-1'),
              unit_price: D('100.00'),
              tax_rate: D('19'),
              tax_code: PurchaseTaxCode.DOMESTIC,
              line_total: D('-119.00'),
              purchase_order_item: null,
            },
          ],
        }),
        legalEntityId: 'le-1',
        siteId: 'site-1',
      },
      RULES,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.grossTotal).toBe('119.00');
    expect(candidate.rows).toMatchObject([
      {
        polarity: 'S',
        net: '100.00',
        tax: '19.00',
        gross: '119.00',
        documentNumber: 'STORNO-LR-2026-001',
      },
    ]);
  });

  it('blocks a bill whose vendor has no numeric creditor account, with the vendor named', () => {
    const blockers = collectBlockersForPurchaseInvoice(
      bill({
        vendor: { id: 'ven-1', name: 'Teile GmbH', account_number: ' ' },
      }),
      RULES,
    );
    expect(blockers.map((blocker) => blocker.code)).toEqual([
      'MISSING_CREDITOR_ACCOUNT',
    ]);
    expect(blockers[0]).toMatchObject({
      documentKind: 'PURCHASE_INVOICE',
      documentId: 'pi-1',
    });
  });

  it('blocks a bill whose vendor has no creditor account at all (null)', () => {
    const blockers = collectBlockersForPurchaseInvoice(
      bill({
        vendor: { id: 'ven-1', name: 'Teile GmbH', account_number: null },
      }),
      RULES,
    );
    expect(blockers.map((blocker) => blocker.code)).toEqual([
      'MISSING_CREDITOR_ACCOUNT',
    ]);
  });

  it('carries the tax code into the booking rows without booking a self-assessment (AUT-2570)', () => {
    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          lines: [
            line('l-1', '0', '100.00', null, PurchaseTaxCode.INTRA_COMMUNITY),
            line('l-2', '0', '50.00'),
          ],
        }),
        legalEntityId: 'le-1',
        siteId: null,
      },
      RULES,
    );
    expect(
      candidate.rows.map((row) => [row.taxCode, row.net, row.tax]),
    ).toEqual([
      ['INTRA_COMMUNITY', '100.00', '0.00'],
      ['DOMESTIC', '50.00', '0.00'],
    ]);
  });

  it('writes the tax code marker and configured DATEV keys/accounts into the serialized DATEV file (AUT-2570, AUT-2885)', () => {
    const datevRules = allocationRulesForProfile(null, {
      purchaseExpenseAccount: '3200',
      datev: { thirdCountryExpenseAccount: '3551' },
    });
    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          lines: [
            line('l-1', '0', '100.00', null, PurchaseTaxCode.INTRA_COMMUNITY),
            line('l-2', '0', '60.00', null, PurchaseTaxCode.REVERSE_CHARGE),
            line('l-3', '0', '40.00', null, PurchaseTaxCode.THIRD_COUNTRY),
            line('l-4', '0', '50.00'),
          ],
        }),
        legalEntityId: 'le-1',
        siteId: null,
      },
      datevRules,
    );
    const result = serializeDatevBuchungsstapel({
      profile: {
        version: 2,
        profileCode: 'ACP-DATEV-DE-EUR-1',
        formatVersion: 'EXTF-700-Buchungsstapel-13',
        chart: 'SKR03',
        accountLength: 4,
        advisorNumber: '12345',
        clientNumber: '1',
        fiscalYearStartMonth: 1,
        defaultDebtorAccount: '1000',
        serializerParams: {},
        isEnabled: true,
      },
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      createdAt: new Date('2026-04-01T00:00:00.000Z'),
      rows: candidate.rows,
    });
    const dataRows = result.csvText
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((row) => row.split(';'));
    expect(
      dataRows.map((fields) => [fields[7], fields[8], fields[13]]),
    ).toEqual([
      ['3200', '"19"', '"ER LR-2026-001 IG"'],
      ['3200', '"94"', '"ER LR-2026-001 RC"'],
      ['3551', '', '"ER LR-2026-001 DL"'],
      ['3200', '', '"ER LR-2026-001"'],
    ]);
  });

  describe('AUT-2885: DATEV IG, RC and third-country keys and blocking', () => {
    const lineWithExportRate = (
      id: string,
      net: string,
      taxCode: PurchaseTaxCode,
      exportTaxRate: number | null,
    ) => ({
      ...line(id, '0', net, null, taxCode),
      export_tax_rate: exportTaxRate !== null ? D(String(exportTaxRate)) : null,
    });

    it('uses default keys 19/18 (IG) and 94/91 (RC) by line export_tax_rate and thirdCountryExpenseAccount for Drittland', () => {
      const rules = allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        purchaseExpenseAccount: '3200',
        datev: { thirdCountryExpenseAccount: '3551' },
      });
      const candidate = buildPurchaseInvoiceCandidate(
        {
          invoice: bill({
            lines: [
              lineWithExportRate(
                'l-1',
                '100.00',
                PurchaseTaxCode.INTRA_COMMUNITY,
                19,
              ),
              lineWithExportRate(
                'l-2',
                '50.00',
                PurchaseTaxCode.INTRA_COMMUNITY,
                7,
              ),
              lineWithExportRate(
                'l-3',
                '80.00',
                PurchaseTaxCode.REVERSE_CHARGE,
                19,
              ),
              lineWithExportRate(
                'l-4',
                '30.00',
                PurchaseTaxCode.REVERSE_CHARGE,
                7,
              ),
              lineWithExportRate(
                'l-5',
                '40.00',
                PurchaseTaxCode.THIRD_COUNTRY,
                null,
              ),
            ],
          }),
          legalEntityId: 'le-1',
          siteId: null,
        },
        rules,
      );
      expect(candidate.blockers).toEqual([]);
      expect(
        candidate.rows.map((row) => [
          row.taxCode,
          row.revenueAccount,
          row.buKey,
          row.net,
        ]),
      ).toEqual([
        ['INTRA_COMMUNITY', '3200', '19', '100.00'],
        ['INTRA_COMMUNITY', '3200', '18', '50.00'],
        ['REVERSE_CHARGE', '3200', '94', '80.00'],
        ['REVERSE_CHARGE', '3200', '91', '30.00'],
        ['THIRD_COUNTRY', '3551', null, '40.00'],
      ]);
    });

    it('uses custom keys configured in the DATEV profile', () => {
      const rules = allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        purchaseExpenseAccount: '3200',
        datev: {
          purchaseTaxKeys: {
            intraCommunity19: '119',
            reverseCharge7: '191',
          },
        },
      });
      const candidate = buildPurchaseInvoiceCandidate(
        {
          invoice: bill({
            lines: [
              lineWithExportRate(
                'l-1',
                '100.00',
                PurchaseTaxCode.INTRA_COMMUNITY,
                19,
              ),
              lineWithExportRate(
                'l-2',
                '30.00',
                PurchaseTaxCode.REVERSE_CHARGE,
                7,
              ),
            ],
          }),
          legalEntityId: 'le-1',
          siteId: null,
        },
        rules,
      );
      expect(candidate.blockers).toEqual([]);
      expect(candidate.rows.map((r) => r.buKey)).toEqual(['119', '191']);
    });

    it('blocks the bill in readiness and export preview (not left out) when a DATEV key is cleared or Drittland account is empty', () => {
      const rulesWithClearedIg = allocationRulesForProfile(
        'ACP-DATEV-DE-EUR-1',
        {
          purchaseExpenseAccount: '3200',
          datev: { purchaseTaxKeys: { intraCommunity19: null } },
        },
      );
      const igCandidate = buildPurchaseInvoiceCandidate(
        {
          invoice: bill({
            lines: [
              lineWithExportRate(
                'l-1',
                '100.00',
                PurchaseTaxCode.INTRA_COMMUNITY,
                19,
              ),
            ],
          }),
          legalEntityId: 'le-1',
          siteId: null,
        },
        rulesWithClearedIg,
      );
      expect(igCandidate.blockers).toEqual([
        expect.objectContaining({
          code: 'PURCHASE_EXPORT_TAX_KEY_MISSING',
          message: expect.stringContaining('intra-community'),
        }),
      ]);
      expect(isLeftOutOfExport(igCandidate)).toBe(false);

      const drittlandCandidate = buildPurchaseInvoiceCandidate(
        {
          invoice: bill({
            lines: [
              lineWithExportRate(
                'l-2',
                '40.00',
                PurchaseTaxCode.THIRD_COUNTRY,
                null,
              ),
            ],
          }),
          legalEntityId: 'le-1',
          siteId: null,
        },
        RULES,
      );
      expect(drittlandCandidate.blockers).toEqual([
        expect.objectContaining({
          code: 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING',
          message: expect.stringContaining('Third-country'),
        }),
      ]);
      expect(isLeftOutOfExport(drittlandCandidate)).toBe(false);

      const readiness = buildAccountingExportReadiness({
        candidates: [igCandidate],
        ownershipBlockers: [],
        sites: [],
        filters: {},
        page: 1,
        limit: 25,
        hrefFor: accountingExportDocumentHref,
      });
      expect(readiness.data[0].status).toBe('BLOCKED');
    });

    it.each([
      PurchaseTaxCode.INTRA_COMMUNITY,
      PurchaseTaxCode.REVERSE_CHARGE,
      PurchaseTaxCode.THIRD_COUNTRY,
    ])(
      'leaves out a legacy %s line that still carries VAT instead of keying it',
      (taxCode) => {
        const candidate = buildPurchaseInvoiceCandidate(
          {
            invoice: bill({
              lines: [line('l-1', '7', '100.00', null, taxCode)],
            }),
            legalEntityId: 'le-1',
            siteId: null,
          },
          allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
            purchaseExpenseAccount: '3200',
            datev: { thirdCountryExpenseAccount: '3551' },
          }),
        );
        expect(candidate.blockers.map((b) => b.code)).toEqual([
          'PURCHASE_RATED_LINE_NOT_EXPORTABLE',
        ]);
        expect(candidate.rows).toEqual([]);
        expect(isLeftOutOfExport(candidate)).toBe(true);
      },
    );

    it('flags a bill whose IG line has no stored rate, and only that one', () => {
      const rules = allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
        purchaseExpenseAccount: '3200',
      });
      const candidateFor = (exportTaxRate: number | null) =>
        buildPurchaseInvoiceCandidate(
          {
            invoice: bill({
              lines: [
                lineWithExportRate(
                  'l-1',
                  '100.00',
                  PurchaseTaxCode.INTRA_COMMUNITY,
                  exportTaxRate,
                ),
              ],
            }),
            legalEntityId: 'le-1',
            siteId: null,
          },
          rules,
        );
      expect(candidateFor(null).exportTaxRateAssumed).toBe(true);
      expect(candidateFor(19).exportTaxRateAssumed).toBeUndefined();
    });

    it('keeps AT (RZL) without prefill so 0% IG/RC bills stay blocked as before', () => {
      const rzlCandidate = buildPurchaseInvoiceCandidate(
        {
          invoice: bill({
            lines: [
              line('l-1', '0', '100.00', null, PurchaseTaxCode.INTRA_COMMUNITY),
            ],
          }),
          legalEntityId: 'le-1',
          siteId: null,
        },
        RZL_RULES,
      );
      expect(rzlCandidate.blockers.map((b) => b.code)).toEqual([
        'PURCHASE_TAX_RATE_UNSUPPORTED',
      ]);
    });
  });

  describe('AUT-2879: return line with a negative sum per VAT rate', () => {
    const returnBill = bill({
      total_amount: D('207.00'),
      lines: [line('l-1', '20', '200.00'), line('l-2', '10', '-30.00')],
    });
    const RZL_MIXED_RULES = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
      purchaseExpenseAccount: '3400',
      rzl: { firmNumber: '1', steuercodes: { vat20: '20', vat10: '10' } },
    });
    const rowsFor = (rules: typeof RULES) =>
      buildPurchaseInvoiceCandidate(
        { invoice: returnBill, legalEntityId: 'le-1', siteId: null },
        rules,
      ).rows;

    it('writes the negative VAT rate on the debit side with a positive amount and keeps the signed total', () => {
      const rows = rowsFor(RZL_MIXED_RULES);
      expect(
        rows.map((row) => [row.taxRate, row.polarity, row.gross, row.tax]),
      ).toEqual([
        ['10.00', 'S', '33.00', '3.00'],
        ['20.00', 'H', '240.00', '40.00'],
      ]);
      const signed = rows.reduce(
        (sum, row) =>
          sum.plus(row.polarity === 'H' ? D(row.gross) : D(row.gross).neg()),
        D('0'),
      );
      expect(signed.toFixed(2)).toBe('207.00');
    });

    it('serializes the RZL file without error', () => {
      const result = serializeRzlFibuImport({
        profile: {
          version: 3,
          profileCode: 'ACP-RZL-AT-EUR-1',
          formatVersion: DEFAULT_RZL_FORMAT_VERSION,
          chart: 'UGB',
          accountLength: 4,
          advisorNumber: null,
          clientNumber: null,
          fiscalYearStartMonth: 1,
          defaultDebtorAccount: '2000',
          serializerParams: {
            rzl: {
              firmNumber: '1',
              costCenterLength: null,
              steuercodes: { vat20: '20', vat10: '10' },
            },
          },
          isEnabled: true,
        },
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        rows: rowsFor(RZL_MIXED_RULES),
      });
      const lines = result.csvText
        .trimEnd()
        .split('\r\n')
        .map((line) => line.split(';'));
      // Split booking: the creditor total (240 - 33), then one line per rate.
      // Columns: 7 Soll, 8 Haben, 9 Steuer, 20 Buchungsart.
      expect(
        lines.map((fields) => [fields[6], fields[7], fields[8], fields[19]]),
      ).toEqual([
        ['0,00', '207,00', '0,00', '4'],
        ['0,00', '30,00', '-3,00', '3'],
        ['200,00', '0,00', '40,00', '3'],
      ]);
    });

    it('serializes the DATEV file without error', () => {
      const result = serializeDatevBuchungsstapel({
        profile: {
          version: 2,
          profileCode: 'ACP-DATEV-DE-EUR-1',
          formatVersion: 'EXTF-700-Buchungsstapel-13',
          chart: 'SKR03',
          accountLength: 4,
          advisorNumber: '12345',
          clientNumber: '1',
          fiscalYearStartMonth: 1,
          defaultDebtorAccount: '1000',
          serializerParams: {},
          isEnabled: true,
        },
        dateFrom: '2026-03-01',
        dateTo: '2026-03-31',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
        rows: buildPurchaseInvoiceCandidate(
          {
            invoice: bill({
              total_amount: D('205.90'),
              lines: [line('l-1', '19', '200.00'), line('l-2', '7', '-30.00')],
            }),
            legalEntityId: 'le-1',
            siteId: null,
          },
          RULES,
        ).rows,
      });
      const bookings = result.csvText
        .trimEnd()
        .split('\r\n')
        .slice(2)
        .map((line) => line.split(';'));
      expect(bookings.map((fields) => [fields[1], fields[0]])).toEqual([
        ['"S"', '32,10'],
        ['"H"', '238,00'],
      ]);
    });
  });

  it('exports a zero-rate bill without a tax key', () => {
    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({ lines: [line('l-1', '0', '40.00')] }),
        legalEntityId: 'le-1',
        siteId: null,
      },
      RULES,
    );
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows[0]).toMatchObject({ buKey: null, gross: '40.00' });
  });

  describe('owner of a bill', () => {
    const order = (legalEntityId: string, siteId: string) => ({
      site_id: siteId,
      site: { legal_entity_id: legalEntityId },
    });

    it('is the legal entity and site of its purchase order', () => {
      expect(
        resolvePurchaseInvoiceOwner(
          bill({ lines: [line('l-1', '19', '10.00', order('le-2', 's-9'))] }),
          ['le-1', 'le-2'],
        ),
      ).toEqual({ legalEntityId: 'le-2', siteId: 's-9' });
    });

    it('is the only legal entity of the tenant when no line has an order', () => {
      expect(resolvePurchaseInvoiceOwner(bill(), ['le-1'])).toEqual({
        legalEntityId: 'le-1',
        siteId: null,
      });
    });

    it('is the stored legal entity, whatever the order lines say', () => {
      expect(
        resolvePurchaseInvoiceOwner(
          bill({
            legal_entity_id: 'le-2',
            lines: [line('l-1', '19', '10.00', order('le-1', 's-1'))],
          }),
          ['le-1', 'le-2'],
        ),
      ).toEqual({ legalEntityId: 'le-2', siteId: null });
    });

    it('is unassigned when several entities could own it', () => {
      expect(resolvePurchaseInvoiceOwner(bill(), ['le-1', 'le-2'])).toEqual({
        legalEntityId: null,
        siteId: null,
      });
      expect(
        resolvePurchaseInvoiceOwner(
          bill({
            lines: [
              line('l-1', '19', '10.00', order('le-1', 's-1')),
              line('l-2', '19', '10.00', order('le-2', 's-2')),
            ],
          }),
          ['le-1', 'le-2'],
        ),
      ).toEqual({ legalEntityId: null, siteId: null });
    });
  });

  describe('loading', () => {
    function prismaWith(
      invoices: ExportPurchaseInvoice[],
      entityIds: string[],
    ) {
      const purchaseInvoiceFindMany = jest.fn().mockResolvedValue(invoices);
      const prisma = {
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        site: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: { findMany: purchaseInvoiceFindMany },
        legalEntity: {
          findMany: jest
            .fn()
            .mockResolvedValue(entityIds.map((id) => ({ id }))),
        },
      } as unknown as PrismaService;
      return { prisma, purchaseInvoiceFindMany };
    }

    const from = new Date('2026-03-01T00:00:00.000Z');
    const to = new Date('2026-03-31T00:00:00.000Z');

    it('queries only posted and paid bills of the tenant inside the period', async () => {
      const { prisma, purchaseInvoiceFindMany } = prismaWith(
        [bill()],
        ['le-1'],
      );

      const candidates = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        from,
        to,
        RULES,
      );

      expect(candidates.map((candidate) => candidate.kind)).toEqual([
        'PURCHASE_INVOICE',
      ]);
      const where = purchaseInvoiceFindMany.mock.calls[0][0].where;
      expect(where.tenant_id).toBe('tenant-1');
      expect(where.status).toEqual({
        in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
      });
      const range = { gte: from, lt: new Date('2026-04-01T00:00:00.000Z') };
      // AUT-4613: the posting date decides; bills without one count with their bill date.
      expect(where.OR).toEqual([
        { posting_date: range },
        { posting_date: null, invoice_date: range },
      ]);
    });

    it('keeps a late posted bill dated with its bill date (AUT-4613)', async () => {
      const posted = bill({
        posting_date: new Date('2026-04-01T00:00:00.000Z'),
      });
      const { prisma } = prismaWith([posted], ['le-1']);

      const [candidate] = await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        from,
        to,
        RULES,
      );

      expect(candidate).toMatchObject({
        date: posted.invoice_date.toISOString().slice(0, 10),
        periodDate: '2026-04-01',
      });
      expect(candidate.rows.map((row) => row.postingDate)).toContain(
        '2026-04-01',
      );
    });

    it('leaves out bills of another legal entity', async () => {
      const { prisma } = prismaWith([bill()], ['le-1', 'le-2']);
      const other = bill({
        id: 'pi-2',
        lines: [
          line('l-9', '19', '10.00', {
            site_id: 's-2',
            site: { legal_entity_id: 'le-2' },
          }),
        ],
      });
      (prisma.purchaseInvoice.findMany as jest.Mock).mockResolvedValue([other]);

      expect(
        await loadAccountingExportCandidates(
          prisma,
          't',
          'le-1',
          from,
          to,
          RULES,
        ),
      ).toEqual([]);
      expect(
        await loadAccountingExportCandidates(
          prisma,
          't',
          'le-2',
          from,
          to,
          RULES,
        ),
      ).toHaveLength(1);
    });

    it('AUT-2882: a stored legal entity puts a bill without order at exactly one entity', async () => {
      const { prisma } = prismaWith(
        [bill({ legal_entity_id: 'le-2' })],
        ['le-1', 'le-2'],
      );
      const load = (legalEntityId: string) =>
        loadAccountingExportCandidates(
          prisma,
          't',
          legalEntityId,
          from,
          to,
          RULES,
        );

      expect(await load('le-1')).toEqual([]);
      const [candidate] = await load('le-2');
      expect(candidate.blockers).toEqual([]);
      expect(candidate.rows).toHaveLength(1);
    });

    it('AUT-2882: a bill without order and without legal entity is blocked "legal entity missing" at every entity, not dropped', async () => {
      const { prisma } = prismaWith([bill()], ['le-1', 'le-2']);
      for (const legalEntityId of ['le-1', 'le-2']) {
        const candidates = await loadAccountingExportCandidates(
          prisma,
          't',
          legalEntityId,
          from,
          to,
          RULES,
        );
        expect(candidates).toHaveLength(1);
        expect(candidates[0].rows).toEqual([]);
        expect(candidates[0].blockers).toEqual([
          expect.objectContaining({
            code: 'MISSING_LEGAL_ENTITY',
            documentId: 'pi-1',
          }),
        ]);
      }
    });

    it("AUT-2882: reads the stored legal entity of the tenant's bills only", async () => {
      const { prisma, purchaseInvoiceFindMany } = prismaWith(
        [bill()],
        ['le-1'],
      );
      await loadAccountingExportCandidates(
        prisma,
        'tenant-1',
        'le-1',
        from,
        to,
        RULES,
      );
      expect(purchaseInvoiceFindMany.mock.calls[0][0].where.tenant_id).toBe(
        'tenant-1',
      );
      expect(
        purchaseInvoiceFindMany.mock.calls[0][0].select.legal_entity_id,
      ).toBe(true);
    });

    it('books a 20 % bill for an RZL profile with an expense account: Steuercode from the rate, no DATEV key', async () => {
      const { prisma } = prismaWith(
        [bill({ lines: [line('l-1', '20', '100.00')] })],
        ['le-1'],
      );
      const candidates = await loadAccountingExportCandidates(
        prisma,
        't',
        'le-1',
        from,
        to,
        RZL_RULES,
      );
      expect(candidates).toHaveLength(1);
      expect(candidates[0].blockers).toEqual([]);
      expect(candidates[0].rows).toEqual([
        expect.objectContaining({
          polarity: 'H',
          taxRate: '20.00',
          gross: '120.00',
          debtorAccount: '70001',
          revenueAccount: '3400',
          buKey: null,
        }),
      ]);
    });

    it('shows bills as blocked when the profile cannot carry them, never silently left out', async () => {
      const { prisma } = prismaWith([bill()], ['le-1']);
      for (const rules of [
        DATEV_ALLOCATION_RULES,
        allocationRulesForProfile(null, {}),
        buildRzlAllocationRules({ vat20: '1' }),
        allocationRulesForProfile('ACP-BMD-AT-EUR-1', {
          purchaseExpenseAccount: '3400',
        }),
      ]) {
        const candidates = await loadAccountingExportCandidates(
          prisma,
          't',
          'le-1',
          from,
          to,
          rules,
        );
        expect(candidates).toHaveLength(1);
        expect(candidates[0].rows).toEqual([]);
        expect(candidates[0].blockers.map((blocker) => blocker.code)).toEqual([
          'PURCHASE_PROFILE_UNSUPPORTED',
        ]);
      }
    });

    it('blocks a bill with a VAT rate that has no input-tax key, with the rate named', async () => {
      const { prisma } = prismaWith(
        [
          bill({ id: 'pi-20', lines: [line('l-1', '20', '100.00')] }),
          bill({ id: 'pi-19' }),
        ],
        ['le-1'],
      );
      const candidates = await loadAccountingExportCandidates(
        prisma,
        't',
        'le-1',
        from,
        to,
        RULES,
      );
      const byId = new Map(candidates.map((entry) => [entry.id, entry]));
      expect(byId.size).toBe(2);
      expect(byId.get('pi-20')?.rows).toEqual([]);
      expect(byId.get('pi-20')?.blockers).toEqual([
        expect.objectContaining({
          code: 'PURCHASE_TAX_RATE_UNSUPPORTED',
          message: expect.stringContaining('20.00%'),
        }),
      ]);
      expect(byId.get('pi-19')?.blockers).toEqual([]);
    });

    it('blocks an RZL bill at a rate without configured Steuercode', async () => {
      const { prisma } = prismaWith(
        [bill({ lines: [line('l-1', '10', '100.00')] })],
        ['le-1'],
      );
      const candidates = await loadAccountingExportCandidates(
        prisma,
        't',
        'le-1',
        from,
        to,
        RZL_RULES,
      );
      expect(candidates[0].blockers.map((blocker) => blocker.code)).toEqual([
        'PURCHASE_TAX_RATE_UNSUPPORTED',
      ]);
    });

    it('AUT-2882: an unassigned bill belongs to the only active legal entity, inactive ones do not count', async () => {
      const { prisma } = prismaWith([bill()], ['le-1']);
      const candidates = await loadAccountingExportCandidates(
        prisma,
        't',
        'le-1',
        from,
        to,
        RULES,
      );
      expect(candidates[0].blockers).toEqual([]);
      expect(
        (prisma.legalEntity.findMany as jest.Mock).mock.calls[0][0].where,
      ).toEqual({ tenant_id: 't', is_active: true });
    });

    it('AUT-2882: raises no tenant-wide ownership blocker for a bill without legal entity', async () => {
      const { prisma } = prismaWith([bill()], ['le-1', 'le-2']);
      expect(
        await loadTenantOwnershipBlockers(prisma, 't', from, to, new Set()),
      ).toEqual([]);
    });
  });

  it('lists a bill in the readiness view with vendor, credit amount, purchase-bill link and blockers', () => {
    const blocked = buildPurchaseInvoiceCandidate(
      {
        invoice: bill({
          vendor: { id: 'ven-1', name: 'Teile GmbH', account_number: '' },
        }),
        legalEntityId: 'le-1',
        siteId: null,
      },
      RULES,
    );
    const view = buildAccountingExportReadiness({
      candidates: [blocked],
      ownershipBlockers: [],
      sites: [],
      filters: { documentKind: 'PURCHASE_INVOICE' },
      page: 1,
      limit: 25,
      hrefFor: accountingExportDocumentHref,
    });

    expect(view.data).toEqual([
      expect.objectContaining({
        kind: 'PURCHASE_INVOICE',
        number: 'LR-2026-001',
        partyName: 'Teile GmbH',
        vendorId: 'ven-1',
        grossTotal: '-119.00',
        status: 'BLOCKED',
        href: '/purchase-bills/pi-1',
        blockers: [
          expect.objectContaining({ code: 'MISSING_CREDITOR_ACCOUNT' }),
        ],
      }),
    ]);
    expect(view.summary.reasons).toEqual([
      { code: 'MISSING_CREDITOR_ACCOUNT', documentCount: 1 },
    ]);
  });

  describe('bills already exported are not exported twice', () => {
    const dto = {
      legalEntityId: 'le-1',
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: '',
      profileVersion: 1,
      idempotencyKey: 'idem',
      acknowledgeOverlap: false,
    };
    const candidate = buildPurchaseInvoiceCandidate(
      { invoice: bill(), legalEntityId: 'le-1', siteId: null },
      RULES,
    );
    const context = (overlaps: unknown[]) =>
      ({
        profile: {
          version: 1,
          profile_code: DEFAULT_DE_PROFILE_CODE,
          is_enabled: true,
        },
        sites: [],
        candidates: [candidate],
        leftOut: summarizeLeftOut([]),
        ownershipBlockers: [],
        profileBlockers: [],
        overlaps,
      }) as unknown as ValidatedExportContext;

    it('lists the bill in the manifest of the run', () => {
      const plan = planAccountingExport(dto, context([]));
      expect(plan.manifest).toEqual([
        expect.objectContaining({
          id: 'pi-1',
          kind: 'PURCHASE_INVOICE',
          number: 'LR-2026-001',
          lineIds: ['l-1'],
        }),
      ]);
      expect(plan.bookingRows).toHaveLength(1);
    });

    it('refuses a second run over the same period until the overlap is acknowledged', () => {
      const overlapping = context([{ id: 'run-1' }]);
      const plan = planAccountingExport(dto, overlapping);
      const request = { ...dto, previewHash: plan.previewHash };

      expect(() => assertExportGeneratable(request, overlapping, plan)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'EXPORT_OVERLAP_NOT_ACKNOWLEDGED',
          }),
        }),
      );
      expect(() =>
        assertExportGeneratable(
          { ...request, acknowledgeOverlap: true },
          overlapping,
          plan,
        ),
      ).not.toThrow();
    });
  });

  describe('a bill the profile cannot carry does not block the run (AUT-2430)', () => {
    const dto = {
      legalEntityId: 'le-1',
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      previewHash: '',
      profileVersion: 1,
      idempotencyKey: 'idem',
      acknowledgeOverlap: false,
    };
    const salesInvoice = {
      ...buildPurchaseInvoiceCandidate(
        { invoice: bill({ id: 'inv-1' }), legalEntityId: 'le-1', siteId: null },
        RULES,
      ),
      kind: 'INVOICE' as const,
    };
    const run = (rules: typeof RULES, bills: ExportPurchaseInvoice[]) => {
      const candidates = [
        salesInvoice,
        ...bills.map((invoice) =>
          buildPurchaseInvoiceCandidate(
            { invoice, legalEntityId: 'le-1', siteId: null },
            rules,
          ),
        ),
      ].filter((candidate) => !isLeftOutOfExport(candidate));
      const context = {
        profile: {
          version: 1,
          profile_code: DEFAULT_DE_PROFILE_CODE,
          is_enabled: true,
        },
        sites: [],
        candidates,
        leftOut: summarizeLeftOut([]),
        ownershipBlockers: [],
        profileBlockers: [],
        overlaps: [],
      } as unknown as ValidatedExportContext;
      const plan = planAccountingExport(dto, context);
      return { context, plan };
    };

    it.each([
      [
        'a profile without expense account',
        allocationRulesForProfile(null, {}),
        bill(),
      ],
      [
        'a rate without input tax key',
        RULES,
        bill({ lines: [line('l-1', '20', '100.00')] }),
      ],
    ])(
      'exports the sales invoice and leaves out the bill for %s',
      (_name, rules, invoice) => {
        const { context, plan } = run(rules, [invoice]);
        expect(plan.blockers).toEqual([]);
        expect(plan.manifest.map((doc) => doc.id)).toEqual(['inv-1']);
        expect(() =>
          assertExportGeneratable(
            { ...dto, previewHash: plan.previewHash },
            context,
            plan,
          ),
        ).not.toThrow();
      },
    );

    it('still blocks the run for a bill that can be fixed: missing creditor account', () => {
      const { plan } = run(RULES, [
        bill({
          vendor: {
            id: 'ven-1',
            name: 'Teile GmbH',
            account_number: 'VEND-MAH',
          },
        }),
      ]);
      expect(plan.blockers.map((entry) => entry.code)).toEqual([
        'MISSING_CREDITOR_ACCOUNT',
      ]);
    });
  });

  describe('export scope', () => {
    const inactiveSite = {
      id: 's-9',
      code: 'X',
      name: 'Alt',
      is_active: false,
    };
    const order = {
      site_id: 's-9',
      site: { legal_entity_id: 'le-1' },
    };
    function scopePrisma() {
      const purchaseInvoiceFindMany = jest
        .fn()
        .mockResolvedValue([
          bill({ lines: [line('l-1', '19', '10.00', order)] }),
        ]);
      const prisma = {
        site: {
          findMany: jest
            .fn()
            .mockImplementation(({ where }: { where: { id?: unknown } }) =>
              Promise.resolve(where.id ? [inactiveSite] : []),
            ),
        },
        invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
        invoice: { findMany: jest.fn().mockResolvedValue([]) },
        creditNote: { findMany: jest.fn().mockResolvedValue([]) },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        vendorCreditNote: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchase: { findMany: jest.fn().mockResolvedValue([]) },
        vehiclePurchasePayment: { findMany: jest.fn().mockResolvedValue([]) },
        accountingExport: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleTradeInRevaluation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        vehicleSale: { findMany: jest.fn().mockResolvedValue([]) },
        vehicleLedgerEntry: { findMany: jest.fn().mockResolvedValue([]) },
        payment: { findMany: jest.fn().mockResolvedValue([]) },
        purchaseInvoice: { findMany: purchaseInvoiceFindMany },
        legalEntity: {
          findMany: jest.fn().mockResolvedValue([{ id: 'le-1' }]),
        },
      } as unknown as PrismaService;
      return { prisma, purchaseInvoiceFindMany };
    }
    const from = new Date('2026-03-01T00:00:00.000Z');
    const to = new Date('2026-03-31T00:00:00.000Z');

    it('counts the site of a bill, so a blocked bill stays in scope', async () => {
      const { prisma } = scopePrisma();
      const sites = await listAccountingExportSites(
        prisma,
        't',
        'le-1',
        from,
        to,
      );
      expect(sites).toEqual([
        { id: 's-9', code: 'X', name: 'Alt', isActive: false },
      ]);
    });
  });
});

describe('AUT-3265: the rounding line of a bill', () => {
  const rounded = () =>
    bill({
      total_amount: D('118.99'),
      lines: [
        line('l-1', '19', '100'),
        {
          ...line('l-2', '0', '0.01'),
          quantity: D('-1'),
          line_total: D('-0.01'),
          is_rounding: true,
        },
      ],
    });

  it('books on the rounding account without VAT, on the opposite side', () => {
    const rules = allocationRulesForProfile(null, {
      purchaseExpenseAccount: '3400',
      roundingAccount: '4840',
    });

    const candidate = buildPurchaseInvoiceCandidate(
      { invoice: rounded(), legalEntityId: 'le-1', siteId: null },
      rules,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toHaveLength(2);
    expect(candidate.rows[0]).toMatchObject({
      revenueAccount: '4840',
      polarity: 'S',
      gross: '0.01',
      tax: '0.00',
      buKey: null,
    });
  });

  it('carries the Steuercode without VAT into an RZL row', () => {
    const rules = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
      purchaseExpenseAccount: '3400',
      roundingAccount: '4840',
      roundingSteuercode: '0',
      rzl: { firmNumber: '1', steuercodes: { vat20: '1' } },
    });

    const candidate = buildPurchaseInvoiceCandidate(
      {
        invoice: {
          ...rounded(),
          lines: [rounded().lines[1]],
        },
        legalEntityId: 'le-1',
        siteId: null,
      },
      rules,
    );

    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows[0]).toMatchObject({
      revenueAccount: '4840',
      roundingSteuercode: '0',
    });
  });

  it('blocks the bill while no rounding account is set', () => {
    expect(
      collectBlockersForPurchaseInvoice(rounded(), RULES).map((b) => b.code),
    ).toContain('ROUNDING_ACCOUNT_MISSING');
  });
});

describe('AUT-3274: the account follows the cost type of a bill line', () => {
  const rules = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
    purchaseExpenseAccount: '5000',
    purchaseCostTypeAccounts: { PARTS: '5010', RENT: '7400' },
    rzl: { firmNumber: '1', steuercodes: { vat20: '20', vat10: '10' } },
  });
  const typed = (
    id: string,
    net: string,
    costType: PurchaseCostType | null,
  ) => ({ ...line(id, '20', net), cost_type: costType });
  const candidateOf = (lines: ExportPurchaseInvoice['lines'], r = rules) =>
    buildPurchaseInvoiceCandidate(
      { invoice: bill({ lines }), legalEntityId: 'le-1', siteId: 'site-1' },
      r,
    );
  const accounts = (lines: ExportPurchaseInvoice['lines'], r = rules) =>
    candidateOf(lines, r).rows.map((row) => [row.revenueAccount, row.net]);

  it('books a bill with two cost types on two accounts', () => {
    expect(
      accounts([
        typed('l-1', '100.00', PurchaseCostType.PARTS),
        typed('l-2', '900.00', PurchaseCostType.RENT),
      ]),
    ).toEqual([
      ['5010', '100.00'],
      ['7400', '900.00'],
    ]);
  });

  it('keeps the default account without a cost type and for a type without an account', () => {
    expect(
      accounts([
        typed('l-1', '10.00', null),
        typed('l-2', '20.00', PurchaseCostType.FREIGHT),
      ]),
    ).toEqual([['5000', '30.00']]);
  });

  it('books a line with a purchase order as parts, also without a stored cost type', () => {
    const ordered = {
      ...line('l-1', '20', '50.00', {
        site_id: 'site-1',
        site: { legal_entity_id: 'le-1' },
      }),
      cost_type: null,
    };
    expect(accounts([ordered])).toEqual([['5010', '50.00']]);
  });

  it('keeps the third-country account of the DATEV profile', () => {
    const datev = allocationRulesForProfile('ACP-DATEV-DE-EUR-1', {
      purchaseExpenseAccount: '3400',
      purchaseCostTypeAccounts: { RENT: '4210' },
      datev: { thirdCountryExpenseAccount: '3559' },
    });
    expect(
      accounts(
        [
          { ...line('l-1', '19', '10.00'), cost_type: PurchaseCostType.RENT },
          {
            ...line('l-2', '0', '20.00', null, PurchaseTaxCode.THIRD_COUNTRY),
            cost_type: PurchaseCostType.RENT,
          },
        ],
        datev,
      ),
    ).toEqual([
      ['3559', '20.00'],
      ['4210', '10.00'],
    ]);
  });

  it('changes the snapshot hash only for a line that has a cost type', () => {
    const plain = candidateOf([line('l-1', '20', '10.00')]).snapshotHash;
    expect(candidateOf([typed('l-1', '10.00', null)]).snapshotHash).toBe(plain);
    expect(
      candidateOf([typed('l-1', '10.00', PurchaseCostType.RENT)]).snapshotHash,
    ).not.toBe(plain);
  });
});
