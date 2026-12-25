import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  allocationRulesForProfile,
  DATEV_ALLOCATION_RULES,
} from './accounting-export-allocation-rules.js';
import {
  buildVehicleOffsetCandidate,
  buildVehiclePurchaseCandidate,
  markVehicleBookingsExported,
  type ExportVehicleOffset,
  type ExportVehiclePurchase,
} from './accounting-export-vehicle-purchases.js';
import { RZL_BOOKING_COLUMNS } from './rzl-format.constants.js';
import { buildRzlFibuImportBookingFields } from './rzl-fibu-import.serializer.js';

const rules = {
  ...DATEV_ALLOCATION_RULES,
  vehiclePurchaseStockAccount: '3200',
  vehiclePurchaseSellerAccount: '70000',
};

const purchase = (
  overrides: Partial<ExportVehiclePurchase> = {},
): ExportVehiclePurchase => ({
  id: 'p1',
  purchase_number: 'VP-1',
  purchase_price: new Prisma.Decimal(1190),
  tax_basis: null,
  received_at: new Date('2026-03-10T09:00:00.000Z'),
  payable_cancelled_at: null,
  export_booked_at: null,
  export_reversed_at: null,
  site_id: 'site-1',
  vendor_id: null,
  seller_invoice_number: null,
  vendor: null,
  customer: {
    first_name: 'Private',
    last_name: 'Seller',
    company_name: null,
  },
  ...overrides,
});

describe('vehicle purchase bookings (AUT-4417)', () => {
  it('debits the vehicle stock account against the private seller', () => {
    const candidate = buildVehiclePurchaseCandidate(purchase(), false, rules);
    expect(candidate.blockers).toEqual([]);
    expect(candidate.partyName).toBe('Private Seller');
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '1190.00',
        tax: '0.00',
        debtorAccount: '3200',
        revenueAccount: '70000',
      }),
    ]);
  });

  it("uses the vendor's own creditor account", () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({
        vendor: { id: 'v1', name: 'Dealer', account_number: '70999' },
      }),
      false,
      rules,
    );
    expect(candidate.rows[0].revenueAccount).toBe('70999');
  });

  it('writes nothing and names each missing account', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase(),
      false,
      DATEV_ALLOCATION_RULES,
    );
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'VEHICLE_STOCK_ACCOUNT_MISSING',
      'VEHICLE_SELLER_ACCOUNT_MISSING',
    ]);
  });

  it('books shown VAT like an incoming bill', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({ tax_basis: 'VAT_SHOWN' }),
      false,
      { ...rules, supportsPurchaseInvoices: true },
    );
    expect(candidate.kind).toBe('VEHICLE_PURCHASE');
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        documentKind: 'PURCHASE_INVOICE',
        polarity: 'H',
        gross: '1190.00',
        tax: '190.00',
        buKey: '9',
        debtorAccount: '70000',
        revenueAccount: '3200',
      }),
    ]);
  });

  it.each([
    ['the purchase', false, 'H'],
    ['its reversal', true, 'S'],
  ])(
    'writes %s with shown VAT to RZL as an incoming bill with Steuercode',
    (_, isReversal, polarity) => {
      const candidate = buildVehiclePurchaseCandidate(
        purchase({
          tax_basis: 'VAT_SHOWN',
          purchase_price: new Prisma.Decimal(1200),
          payable_cancelled_at: isReversal ? new Date() : null,
        }),
        isReversal,
        {
          ...allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
            rzl: { steuercodes: { vat20: '20' } },
          }),
          vehiclePurchaseStockAccount: '3200',
          vehiclePurchaseSellerAccount: '70000',
        },
      );
      expect(candidate.blockers).toEqual([]);
      const fields = buildRzlFibuImportBookingFields(candidate.rows[0], {
        vat20: '20',
        vat13: null,
        vat10: null,
      });
      const booking = Object.fromEntries(
        RZL_BOOKING_COLUMNS.map((column, index) => [column, fields[index]]),
      );
      expect(booking).toMatchObject({
        BUCHUNGSART: 'ER',
        OP_BELEGNUMMER: '"VP-1"',
        STEUERCODE: '20',
        SOLL_HABEN: polarity,
        BETRAG: '1200,00',
        KONTO: '"70000"',
        GEGENKONTO: '"3200"',
      });
    },
  );

  it('reverses a cancelled purchase with a counter booking on the cancel day', () => {
    const candidate = buildVehiclePurchaseCandidate(
      purchase({
        payable_cancelled_at: new Date('2026-04-02T09:00:00.000Z'),
        export_booked_at: new Date(),
      }),
      true,
      rules,
    );
    expect(candidate.id).not.toBe('p1');
    expect(candidate.date).toBe('2026-04-02');
    expect(candidate.rows[0].polarity).toBe('H');
    expect(candidate.grossTotal).toBe('1190.00');
  });

  const offset = (debtorSnapshot: unknown): ExportVehicleOffset =>
    ({
      id: 'o1',
      amount: new Prisma.Decimal(300),
      paid_at: new Date('2026-03-11T00:00:00.000Z'),
      cancelled_at: null,
      export_booked_at: null,
      export_reversed_at: null,
      vehicle_purchase: purchase(),
      invoice_payment: {
        invoice: {
          invoice_number: 'RE-1',
          items: [{ accounting_snapshot: debtorSnapshot }],
        },
      },
    }) as ExportVehicleOffset;

  it('blocks an offset whose invoice has no frozen debtor account', () => {
    const candidate = buildVehicleOffsetCandidate(offset(null), false, rules);
    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toContain(
      'ACCOUNTING_MAPPING_INCOMPLETE',
    );
  });

  it('clears the seller against the debtor account of the offset invoice', () => {
    const candidate = buildVehicleOffsetCandidate(
      offset({
        revenueAccount: '8400',
        debtorAccount: '10001',
        taxMode: 'STANDARD',
        taxRate: '19.00',
        countryIso: 'DE',
      }),
      false,
      rules,
    );
    expect(candidate.blockers).toEqual([]);
    expect(candidate.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '300.00',
        debtorAccount: '70000',
        revenueAccount: '10001',
      }),
    ]);
  });

  it('claims what it wrote and reports a booking another run claimed first', async () => {
    const candidate = buildVehiclePurchaseCandidate(purchase(), false, rules);
    const claims: unknown[] = [];
    const tx = (count: number) =>
      ({
        vehiclePurchase: {
          updateMany: async (args: unknown) => {
            claims.push(args);
            return { count };
          },
        },
      }) as unknown as Prisma.TransactionClient;
    const at = new Date();
    await expect(
      markVehicleBookingsExported(tx(1), 't1', [candidate], at),
    ).resolves.toBe(true);
    await expect(
      markVehicleBookingsExported(tx(0), 't1', [candidate], at),
    ).resolves.toBe(false);
    expect(claims[0]).toEqual({
      where: { tenant_id: 't1', id: { in: ['p1'] }, export_booked_at: null },
      data: { export_booked_at: at },
    });
  });
});
