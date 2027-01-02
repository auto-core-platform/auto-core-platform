import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { orderBlocksWindow } from './loaner-open-order.helpers.js';

const hours = (offset: number) =>
  new Date(Date.UTC(2026, 9, 10, 8) + offset * 3_600_000);
const window = { from: hours(24), to: hours(48), asOf: hours(0) };
const order = (
  status: WorkshopOrderStatus,
  start: number | null,
  end: number | null,
) => ({
  vehicle_id: 'v1',
  order_number: 'WA-1',
  status,
  scheduled_start_at: start === null ? null : hours(start),
  scheduled_end_at: end === null ? null : hours(end),
  createdAt: hours(-1),
});

describe('orderBlocksWindow (AUT-3996)', () => {
  it('blocks an appointment only during its planned time', () => {
    const { SCHEDULED } = WorkshopOrderStatus;
    expect(orderBlocksWindow(order(SCHEDULED, 30, 32), window)).toBe(true);
    expect(orderBlocksWindow(order(SCHEDULED, 2, 4), window)).toBe(false);
    expect(orderBlocksWindow(order(SCHEDULED, 60, 62), window)).toBe(false);
  });

  it('keeps a car in the workshop busy without a planned end', () => {
    const { INTAKE } = WorkshopOrderStatus;
    expect(orderBlocksWindow(order(INTAKE, null, null), window)).toBe(true);
  });

  it('frees a car in the workshop after its planned end unless that is past', () => {
    const { IN_PROGRESS } = WorkshopOrderStatus;
    expect(orderBlocksWindow(order(IN_PROGRESS, -4, 2), window)).toBe(false);
    expect(orderBlocksWindow(order(IN_PROGRESS, -8, -2), window)).toBe(true);
  });
});
