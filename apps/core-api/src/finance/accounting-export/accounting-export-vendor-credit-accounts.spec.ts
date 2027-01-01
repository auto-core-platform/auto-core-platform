import { describe, expect, it } from '@jest/globals';
import {
  Prisma,
  PurchaseCostType,
  PurchasePriceChoice,
  PurchaseTaxCode,
} from '@prisma/client';
import { allocationRulesForProfile } from './accounting-export-allocation-rules.js';
import {
  buildPurchaseInvoiceCandidate,
  type ExportPurchaseInvoice,
} from './accounting-export-purchase-invoices.js';
import {
  buildVendorCreditNoteCandidate,
  type ExportVendorCreditNote,
} from './accounting-export-vendor-credit-notes.js';
import { buildRzlFibuImportLines } from './rzl-fibu-import.serializer.js';

const D = (value: string) => new Prisma.Decimal(value);
const DEFAULT_ACCOUNT = '4900';
const PARTS_ACCOUNT = '3200';
const accounts = {
  purchaseExpenseAccount: DEFAULT_ACCOUNT,
  purchaseCostTypeAccounts: {
    PARTS: PARTS_ACCOUNT,
    FREIGHT: '4730',
    EXTERNAL_SERVICE: '4909',
  },
};
const DATEV = allocationRulesForProfile(null, accounts);
const RZL = allocationRulesForProfile('ACP-RZL-AT-EUR-1', {
  ...accounts,
  rzl: { firmNumber: '1', steuercodes: { vat20: '1' } },
});
const VENDOR = { id: 'v-1', name: 'Teile GmbH', account_number: '70001' };

type Bill = NonNullable<ExportVendorCreditNote['purchase_invoice']>;

function line(overrides: Partial<Bill['lines'][number]> = {}) {
  return {
    tax_rate: D('19'),
    tax_code: PurchaseTaxCode.DOMESTIC,
    export_tax_rate: null,
    line_total: D('119'),
    cost_type: null,
    is_rounding: false,
    purchase_order_item_id: null,
    vehicle_purchase_id: null,
    price_choice: null,
    ...overrides,
  };
}

const bill = (...lines: Bill['lines']): Bill => ({
  vendor_invoice_number: 'LR-9',
  lines,
});

function credit(
  overrides: Partial<ExportVendorCreditNote> = {},
): ExportVendorCreditNote {
  return {
    id: 'vc-1',
    credit_number: 'GS-55',
    credit_date: new Date('2026-03-10T00:00:00.000Z'),
    posting_date: null,
    total_amount: D('119.00'),
    tax_rate: D('19'),
    tax_code: PurchaseTaxCode.DOMESTIC,
    export_tax_rate: null,
    legal_entity_id: 'le-1',
    vendor: VENDOR,
    cost_type: null,
    cost_type_chosen: false,
    return_credits: [],
    purchase_invoice: null,
    ...overrides,
  };
}

const build = (overrides: Partial<ExportVendorCreditNote>, rules = DATEV) =>
  buildVendorCreditNoteCandidate(credit(overrides), ['le-1'], rules);
const accountOf = (overrides: Partial<ExportVendorCreditNote>, rules = DATEV) =>
  build(overrides, rules).rows[0].revenueAccount;

const PARTS = line({ cost_type: PurchaseCostType.PARTS });
const FREIGHT = line({ cost_type: PurchaseCostType.FREIGHT });

describe('expense account of supplier credits (AUT-4885)', () => {
  it('follows the bill, typed or ordered, without a stored cost type', () => {
    expect(accountOf({ purchase_invoice: bill(PARTS) })).toBe(PARTS_ACCOUNT);
    expect(
      accountOf({
        purchase_invoice: bill(line({ purchase_order_item_id: 'poi-1' })),
      }),
    ).toBe(PARTS_ACCOUNT);
  });

  it('books a reverse charge credit on the account and tax key of its bill', () => {
    const tax = {
      tax_code: PurchaseTaxCode.REVERSE_CHARGE,
      tax_rate: D('0'),
      export_tax_rate: D('19'),
    };
    const invoice: ExportPurchaseInvoice = {
      id: 'b-1',
      vendor_invoice_number: 'LR-9',
      invoice_date: new Date('2026-03-01T00:00:00.000Z'),
      total_amount: D('119'),
      legal_entity_id: 'le-1',
      vendor: VENDOR,
      lines: [
        {
          id: 'l-1',
          quantity: D('1'),
          unit_price: D('119'),
          line_total: D('119'),
          cost_type: PurchaseCostType.EXTERNAL_SERVICE,
          purchase_order_item: null,
          ...tax,
        },
      ],
    };
    const [billRow] = buildPurchaseInvoiceCandidate(
      { invoice, legalEntityId: 'le-1', siteId: null },
      DATEV,
    ).rows;
    const [creditRow] = build({
      ...tax,
      purchase_invoice: bill(
        line({ ...tax, cost_type: PurchaseCostType.EXTERNAL_SERVICE }),
      ),
    }).rows;

    expect(creditRow.revenueAccount).toBe('4909');
    expect(creditRow.revenueAccount).toBe(billRow.revenueAccount);
    expect(creditRow.buKey).toBe(billRow.buKey);
    expect(creditRow.polarity).not.toBe(billRow.polarity);
  });

  it('books the credit of a supplier return on the parts account', () => {
    expect(accountOf({ return_credits: [{ id: 'r-1' }] })).toBe(PARTS_ACCOUNT);
  });

  it('uses the choice of the user before everything else, also "no cost type"', () => {
    const facts = {
      purchase_invoice: bill(PARTS, FREIGHT),
      return_credits: [{ id: 'r-1' }],
      cost_type_chosen: true,
    };
    expect(accountOf({ ...facts, cost_type: PurchaseCostType.FREIGHT })).toBe(
      '4730',
    );
    expect(accountOf({ ...facts, cost_type: null })).toBe(DEFAULT_ACCOUNT);
  });

  it('keeps the default account without a bill and for an old credit whose bill has two accounts', () => {
    expect(accountOf({})).toBe(DEFAULT_ACCOUNT);
    expect(accountOf({ purchase_invoice: bill(PARTS, FREIGHT) })).toBe(
      DEFAULT_ACCOUNT,
    );
  });

  it('counts accounts, not cost types, and only lines at the VAT rate of the credit', () => {
    const shared = allocationRulesForProfile(null, {
      ...accounts,
      purchaseCostTypeAccounts: { PARTS: '3200', FREIGHT: '3200' },
    });
    expect(accountOf({ purchase_invoice: bill(PARTS, FREIGHT) }, shared)).toBe(
      '3200',
    );
    expect(
      accountOf({
        purchase_invoice: bill(PARTS, { ...FREIGHT, tax_rate: D('7') }),
      }),
    ).toBe(PARTS_ACCOUNT);
  });

  it('books the credit for a complained car price where the difference is: on the default account', () => {
    const car = line({
      vehicle_purchase_id: 'vp-1',
      price_choice: PurchasePriceChoice.COMPLAINT,
    });
    expect(accountOf({ purchase_invoice: bill(car) })).toBe(DEFAULT_ACCOUNT);
  });

  it('writes the account of the bill into the RZL file', () => {
    const { rows } = build(
      {
        tax_rate: D('20'),
        total_amount: D('120.00'),
        purchase_invoice: bill({ ...PARTS, tax_rate: D('20') }),
      },
      RZL,
    );
    const lines = buildRzlFibuImportLines(rows, { vat20: '1' });

    expect(lines.flat()).toContain(PARTS_ACCOUNT);
    expect(lines.flat()).not.toContain(DEFAULT_ACCOUNT);
  });

  it('does not make an exported credit look changed, but a later choice does', () => {
    const before = build({}).snapshotHash;
    expect(build({ purchase_invoice: bill(PARTS) }).snapshotHash).toBe(before);
    expect(build({ return_credits: [{ id: 'r-1' }] }).snapshotHash).toBe(
      before,
    );
    expect(build({ cost_type_chosen: true }).snapshotHash).not.toBe(before);
  });
});
