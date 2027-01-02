import { describe, expect, it } from 'vitest';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

describe('normalizeWorkshopOrder invoice lines (AUT-4962)', () => {
  it('names the order lines of each invoice, without lines that are not from the order', () => {
    const invoice = (id: string, status: string, lines: (string | null)[]) => ({
      id,
      status,
      cost_bearer: 'WARRANTY',
      billing_round: 0,
      items: lines.map((line) => ({ workshop_task_line_item_id: line })),
    });
    const { invoices } = normalizeWorkshopOrder({
      billing_round: 0,
      loaner_bookings: [],
      online_booking_request: null,
      invoices: [
        invoice('maker', 'ISSUED', ['line-1', null, 'line-2']),
        invoice('insurer', 'DRAFT', ['line-3']),
      ],
    } as never);
    expect(invoices).toEqual([
      expect.objectContaining({
        id: 'maker',
        line_item_ids: ['line-1', 'line-2'],
      }),
      expect.objectContaining({ id: 'insurer', line_item_ids: ['line-3'] }),
    ]);
    expect(invoices[0]).not.toHaveProperty('items');
  });
});
