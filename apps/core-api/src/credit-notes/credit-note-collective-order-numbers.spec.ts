import { describe, expect, it } from 'vitest';
import {
  collectiveDelivery,
  collectiveLine,
  prepareCollective,
} from '../invoices/collective/collective-invoice.spec.support.js';
import { d } from './credit-note-collective-amounts.spec.support.js';
import { withStructuredFacts } from './credit-note-e-invoice.js';
import {
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
} from './credit-note-snapshot.js';

describe('order numbers on a collective credit note (AUT-4910)', () => {
  async function credit(...itemIds: string[]) {
    const { snapshot: original } = await prepareCollective({
      deliveries: [
        collectiveDelivery('1', { customerOrderNumber: 'PO-1' }),
        collectiveDelivery('2', { customerOrderNumber: 'PO-2' }),
        collectiveDelivery('3'),
      ],
      lines: [
        collectiveLine('a', '1', '10.00'),
        collectiveLine('b', '2', '20.00'),
        collectiveLine('c', '3', '30.00'),
      ],
    });
    const day = new Date('2026-12-31T12:00:00.000Z');
    const note = buildCreditNoteSnapshot({
      originalSnapshot: original,
      originalInvoiceId: 'invoice-1',
      originalInvoiceNumber: 'RE-1',
      originalInvoiceDate: day,
      reason: 'Falscher Preis',
      creditDate: day,
      isFullCredit: false,
      lineSnapshots: itemIds.map((id) =>
        buildCreditNoteLineSnapshot({
          originalItemId: id,
          originalSnapshotItem: original.items.find((item) => item.id === id)!,
          quantity: d(1),
          net: d(10),
          tax: d(2),
          gross: d(12),
        }),
      ),
      committedAt: day,
    });
    return { original, note };
  }

  it('names the numbers of the credited delivery notes only', async () => {
    expect((await credit('b')).note.customer_order_number).toBe('PO-2');
    expect((await credit('a', 'b')).note.customer_order_number).toBe(
      'PO-1, PO-2',
    );
    expect((await credit('c')).note).not.toHaveProperty(
      'customer_order_number',
    );
  });

  it('leaves them to the delivery headings on a structured credit note', async () => {
    const { original, note } = await credit('b');

    const structured = withStructuredFacts(note, original);

    expect(structured).not.toHaveProperty('customer_order_number');
    expect(structured).toMatchObject({
      deliveries: [{ customer_order_number: 'PO-2' }],
    });
  });
});
