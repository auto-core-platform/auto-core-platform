import { describe, expect, it } from 'vitest';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import {
  resolveRescheduleNoticeMarker,
  type RescheduleNoticeSubject,
} from './workshop-reschedule-notice.helpers.js';

const MONDAY = new Date('2026-12-07T07:00:00.000Z');
const WEDNESDAY = new Date('2026-12-09T07:00:00.000Z');
const THURSDAY = new Date('2026-12-10T07:00:00.000Z');

function subject(
  overrides: Partial<RescheduleNoticeSubject> = {},
): RescheduleNoticeSubject {
  return {
    purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
    customer_id: 'customer-1',
    status: WorkshopOrderStatus.SCHEDULED,
    scheduled_start_at: MONDAY,
    reschedule_notice_from_start_at: null,
    ...overrides,
  };
}

describe('resolveRescheduleNoticeMarker (AUT-2078)', () => {
  it('marks the told start when a customer appointment moves to another time', () => {
    expect(resolveRescheduleNoticeMarker(subject(), WEDNESDAY)).toEqual(MONDAY);
  });

  it('leaves the marker alone for a bay change or a longer slot on the same start', () => {
    expect(resolveRescheduleNoticeMarker(subject(), MONDAY)).toBeUndefined();
  });

  it('keeps the start the customer knows when the order moves again before they were told', () => {
    const open = subject({
      scheduled_start_at: WEDNESDAY,
      reschedule_notice_from_start_at: MONDAY,
    });
    expect(resolveRescheduleNoticeMarker(open, THURSDAY)).toEqual(MONDAY);
  });

  it('clears the marker when the order is moved back to the start the customer knows', () => {
    const open = subject({
      scheduled_start_at: WEDNESDAY,
      reschedule_notice_from_start_at: MONDAY,
    });
    expect(resolveRescheduleNoticeMarker(open, MONDAY)).toBeNull();
  });

  it.each([
    ['an order without a customer', { customer_id: null }],
    ['a stock prep order', { purpose: WorkshopOrderPurpose.STOCK_PREP }],
    ['an order already at intake', { status: WorkshopOrderStatus.INTAKE }],
    ['an order without a first slot', { scheduled_start_at: null }],
  ])('does not mark %s', (_name, overrides) => {
    expect(
      resolveRescheduleNoticeMarker(subject(overrides), WEDNESDAY),
    ).toBeUndefined();
  });
});
