import { InvoiceStatus, WorkshopOrderStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import {
  computeInvoiceBalance,
  derivePaymentState,
  type InvoiceBalanceInput,
} from '../finance/receivables/invoice-balance.js';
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

type BoardInvoice = InvoiceBalanceInput & {
  status: InvoiceStatus;
  fully_credited_at?: Date | null;
};

function issuedInvoiceState(invoice: BoardInvoice): BoardInvoiceState {
  if (invoice.status === InvoiceStatus.DRAFT) return BoardInvoiceState.DRAFT;
  // A write-off keeps the status ISSUED (AUT-4237).
  if (derivePaymentState(computeInvoiceBalance(invoice)) === 'WRITTEN_OFF') {
    return BoardInvoiceState.WRITTEN_OFF;
  }
  return invoice.status === InvoiceStatus.PAID
    ? BoardInvoiceState.PAID
    : BoardInvoiceState.OPEN;
}

/** Least settled first. */
const BOARD_INVOICE_STATE_ORDER = [
  BoardInvoiceState.OPEN,
  BoardInvoiceState.DRAFT,
  BoardInvoiceState.WRITTEN_OFF,
  BoardInvoiceState.PAID,
];

/**
 * Invoice state shown on the card. With split invoices the least settled issued one wins.
 * A fully credited invoice keeps its status but no longer counts (AUT-4049).
 */
export function boardInvoiceState(invoices: BoardInvoice[]): BoardInvoiceState {
  const states = new Set(
    invoices
      .filter(
        (i) => i.status !== InvoiceStatus.CANCELLED && !i.fully_credited_at,
      )
      .map(issuedInvoiceState),
  );
  return (
    BOARD_INVOICE_STATE_ORDER.find((state) => states.has(state)) ??
    BoardInvoiceState.NONE
  );
}
