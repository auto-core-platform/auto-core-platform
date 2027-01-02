import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  cancellationState,
  cancellationText,
  effectiveStatus,
  isOnPartsList,
  openQuantity,
  requestChannel,
  supplierKnows,
} from './part-cancellation.rules.js';

const qty = (value: number) => new Prisma.Decimal(value);

describe('part cancellation rules (AUT-4593)', () => {
  it('cancels only what is ordered and not received', () => {
    expect(
      openQuantity({ quantity: qty(4), quantity_received: qty(1) }).toString(),
    ).toBe('3');
    expect(
      openQuantity({ quantity: qty(1), quantity_received: qty(2) }).toString(),
    ).toBe('0');
  });

  it('treats a draft as unknown to the supplier until it was sent or uploaded', () => {
    const draft = { status: 'DRAFT' as const, sent_at: null };
    expect(supplierKnows(draft)).toBe(false);
    expect(supplierKnows({ ...draft, order_uploads: [{}] })).toBe(true);
    expect(supplierKnows({ status: 'SENT', sent_at: null })).toBe(true);
    expect(supplierKnows({ status: 'DRAFT', sent_at: new Date() })).toBe(true);
  });

  it('ends an unanswered request once everything arrived', () => {
    expect(cancellationState('REQUESTED', qty(0))).toBe('ARRIVED');
    expect(cancellationState('REQUESTED', qty(1))).toBe('REQUESTED');
    expect(cancellationState(undefined, qty(1))).toBe('OPEN');
  });

  it('takes a reassigned part up again once the new job drops it too', () => {
    expect(effectiveStatus('REASSIGNED', true)).toBe('OPEN');
    expect(effectiveStatus('REASSIGNED', false)).toBe('REASSIGNED');
    expect(effectiveStatus('KEEP_STOCK', true)).toBe('KEEP_STOCK');
    expect(effectiveStatus(undefined, false)).toBe('OPEN');
  });

  it('keeps on the parts list what still needs a look', () => {
    const entry = { abandoned: true, acknowledged: false };
    expect(isOnPartsList({ ...entry, state: 'OPEN' })).toBe(true);
    expect(isOnPartsList({ ...entry, abandoned: false, state: 'OPEN' })).toBe(
      false,
    );
    expect(isOnPartsList({ ...entry, state: 'REFUSED' })).toBe(true);
    expect(
      isOnPartsList({ ...entry, acknowledged: true, state: 'REFUSED' }),
    ).toBe(false);
    expect(isOnPartsList({ ...entry, state: 'CONFIRMED' })).toBe(false);
  });

  it('asks the way the brand is ordered', () => {
    expect(requestChannel('PORTAL', 'a@vendor.test')).toBe('PORTAL');
    expect(requestChannel('FILE', null)).toBe('PORTAL');
    expect(requestChannel('EMAIL', 'a@vendor.test')).toBe('EMAIL');
    expect(requestChannel(undefined, null)).toBe('PHONE');
  });

  it('names the order, the part and the open quantity in both languages', () => {
    const data = {
      orderNumber: 'PO-2026-0007',
      vendorName: 'Teile AG',
      buyerName: 'Autohaus',
      sku: 'KIT-1',
      partName: 'Kupplungssatz',
      quantity: '1',
      unit: 'pcs',
    };
    expect(cancellationText(data, 'de').text).toContain(
      '1 Stk. × KIT-1 Kupplungssatz',
    );
    expect(cancellationText(data, 'en').text).toContain(
      '1 pcs × KIT-1 Kupplungssatz',
    );
    expect(
      cancellationText({ ...data, quantity: '1.5', unit: 'l' }, 'de').text,
    ).toContain('1,5 l × KIT-1');
    expect(cancellationText(data, 'en').subject).toBe(
      'Cancellation request for purchase order PO-2026-0007',
    );
  });
});
