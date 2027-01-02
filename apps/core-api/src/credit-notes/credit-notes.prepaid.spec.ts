import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus } from '@prisma/client';
import { CreditNotesService } from './credit-notes.service.js';

function item(id: string, net: string, tax: string) {
  return {
    id,
    description: id,
    quantity: '1.000',
    unit_price: net,
    tax_rate: '20.00',
    line_discount_type: null,
    line_discount_value: null,
    net,
    tax,
    gross: (Number(net) + Number(tax)).toFixed(2),
    revenue_group_name: null,
    accounting_allocation: null,
  };
}

/** AUT-3338: a final invoice whose down payment covered all of it. */
const snapshot = {
  schema_version: 2,
  document_kind: 'INVOICE',
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  currency: 'EUR',
  seller: { name: 'Autohaus' },
  snapshot_created_at: '2026-01-10T00:00:00.000Z',
  vat_calculation: 'PER_RATE',
  tax_mode: 'STANDARD',
  items: [
    item('engine', '1000.00', '200.00'),
    item('deducted', '-1000.00', '-200.00'),
  ],
  tax_breakdown: [{ rate: '20.00', net: '0.00', tax: '0.00', gross: '0.00' }],
  total_net: '0.00',
  total_tax: '0.00',
  total_gross: '0.00',
  down_payments: [{ line_id: 'deducted', number: 'RE-1' }],
};

function preview(original: object, dto: object) {
  const service = new CreditNotesService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internals = service as unknown as Record<string, () => unknown>;
  vi.spyOn(internals, 'loadOriginalInvoice').mockImplementation(async () => ({
    id: 'inv-1',
    status: InvoiceStatus.PAID,
    snapshot: original,
    items: [{ id: 'engine' }, { id: 'deducted' }],
  }));
  vi.spyOn(internals, 'assertEligibleOriginal').mockReturnValue(undefined);
  vi.spyOn(internals, 'loadPriorCredits').mockImplementation(async () => []);
  vi
    .spyOn(internals, 'loadPriorCreditTaxBuckets')
    .mockImplementation(async () => []);
  return service.previewDraft('tenant-1', 'inv-1', dto as never);
}

describe('credit note of a fully prepaid final invoice (AUT-3338)', () => {
  it('can be credited in full, although it refunds nothing', async () => {
    const { totals } = await preview(snapshot, { mode: 'FULL' });

    expect(totals.gross.toFixed(2)).toBe('0.00');
    expect(totals.net.toFixed(2)).toBe('0.00');
  });

  it('keeps refusing a partial credit that refunds nothing', async () => {
    await expect(
      preview(snapshot, {
        mode: 'PARTIAL',
        lines: [{ originalItemId: 'deducted', quantity: '1' }],
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('keeps refusing a zero total without a down payment', async () => {
    await expect(
      preview({ ...snapshot, down_payments: undefined }, { mode: 'FULL' }),
    ).rejects.toMatchObject({
      response: { code: 'NEGATIVE_LINE_CREDIT_UNSUPPORTED' },
    });
  });
});
