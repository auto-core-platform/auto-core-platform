import { InvoiceStatus, WorkshopOrderStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { BoardInvoiceState } from './dto/board-response.dto.js';

/**
 * The handover can be recorded since AUT-2650. An order invoiced before that has no handover date
 * although the car is long gone, so it counts as collected. Judged by `snapshot_created_at`, which only
 * issuing an invoice writes. The invoice date is no use: a workshop draft keeps the day it was created.
 */
export const HANDOVER_TRACKING_SINCE = new Date('2026-12-18T00:00:00.000Z');

/**
 * Finished cars still in the yard (AUT-3738): done and not handed over, whatever the invoice says. One rule for the
 * board and for the order list filter "ready for pickup" behind the dashboard widget (AUT-2849).
 */
export function boardPickupWhere(): Prisma.WorkshopOrderWhereInput {
  return {
    vehicle_handed_over_at: null,
    OR: [
      { status: WorkshopOrderStatus.COMPLETED },
      {
        status: WorkshopOrderStatus.INVOICED,
        invoices: {
          some: {
            snapshot: {
              path: ['snapshot_created_at'],
              gte: HANDOVER_TRACKING_SINCE.toISOString(),
            },
          },
        },
      },
    ],
  };
}

/**
 * Invoice state shown on the card. With split invoices the least settled issued one wins.
 * A fully credited invoice keeps its status but no longer counts (AUT-4049).
 */
export function boardInvoiceState(
  invoices: Array<{
    status: InvoiceStatus;
    fully_credited_at?: Date | null;
  }>,
): BoardInvoiceState {
  const live = invoices.filter(
    (i) => i.status !== InvoiceStatus.CANCELLED && !i.fully_credited_at,
  );
  if (live.length === 0) return BoardInvoiceState.NONE;
  if (
    live.some(
      (i) =>
        i.status === InvoiceStatus.ISSUED ||
        i.status === InvoiceStatus.FINALIZED,
    )
  ) {
    return BoardInvoiceState.OPEN;
  }
  if (live.some((i) => i.status === InvoiceStatus.DRAFT)) {
    return BoardInvoiceState.DRAFT;
  }
  return BoardInvoiceState.PAID;
}
