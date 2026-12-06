import { InvoiceStatus, Prisma, type Invoice } from '@prisma/client';
import { buildInvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';
import { assertSettlementInvoiceSlice } from './settlement-snapshot.validation.js';

const snapshot = buildInvoiceSnapshotV2({
  invoice: {
    id: 'inv-1',
    tax_mode: 'STANDARD',
    global_discount_type: null,
    global_discount_value: null,
    date: new Date('2026-09-01T10:00:00.000Z'),
    due_date: new Date('2026-09-15T10:00:00.000Z'),
    supply_date_from: null,
    supply_date_to: null,
    notes: null,
    total_gross: new Prisma.Decimal('120.00'),
    customer: { type: 'PRIVATE', first_name: 'Erika', last_name: 'Beispiel' },
    vehicle: null,
  } as never,
  seller: {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Test GmbH',
    country_iso: 'AT',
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
    payment_terms_text: null,
  } as never,
  siteId: '00000000-0000-4000-8000-000000000002',
  legalEntityId: '00000000-0000-4000-8000-000000000001',
  lineAllocations: [
    {
      id: 'line-1',
      description: 'Service',
      quantity: new Prisma.Decimal('1'),
      unitPrice: new Prisma.Decimal('100.00'),
      taxRate: new Prisma.Decimal('20.00'),
      lineDiscountType: null,
      lineDiscountValue: null,
      revenueGroupName: null,
      accountingAllocation: {} as never,
    },
  ],
});

function makeInvoice(overrides: Partial<Invoice>): Invoice {
  return {
    id: 'inv-1',
    status: InvoiceStatus.ISSUED,
    workshop_order_id: null,
    sales_order_id: null,
    vehicle_sale_id: null,
    tax_mode: 'STANDARD',
    currency: 'EUR',
    total_gross: new Prisma.Decimal('120.00'),
    snapshot,
    ...overrides,
  } as unknown as Invoice;
}

describe('assertSettlementInvoiceSlice (AUT-1600 any invoice source)', () => {
  it.each<[string, Partial<Invoice>]>([
    ['workshop order', { workshop_order_id: 'wo-1' }],
    ['sales order (counter sale)', { sales_order_id: 'so-1' }],
    ['vehicle sale', { vehicle_sale_id: 'vs-1' }],
  ])('accepts an ISSUED invoice from a %s', (_name, overrides) => {
    expect(assertSettlementInvoiceSlice(makeInvoice(overrides))).toBe(snapshot);
  });

  it.each([InvoiceStatus.DRAFT, InvoiceStatus.PAID])(
    'still rejects a %s invoice with SETTLEMENT_NOT_IN_SLICE',
    (status) => {
      expect(() => assertSettlementInvoiceSlice(makeInvoice({ status }))).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE,
          }),
        }),
      );
    },
  );
});
