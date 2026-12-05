import { Injectable } from '@nestjs/common';
import type { Prisma, WorkshopBookingRequestReason } from '@prisma/client';

export type BookingDecisionNotice = {
  tenantId: string;
  siteId: string;
  requestId: string;
  email: string;
  locale: string;
  slotStartAt: Date | null;
  slotEndAt: Date | null;
};

/**
 * Hook for the customer mail of an accept, a reject and a hold expiry (ADR-0041 §8). The mail ticket (N1-5) binds
 * this port to the `NotificationOutbox` and writes its row on the transaction passed in, so the row commits or
 * rolls back with the status change. This ticket sends nothing itself.
 */
export abstract class OnlineBookingDecisionNotifier {
  abstract requestAccepted(
    tx: Prisma.TransactionClient,
    notice: BookingDecisionNotice & { orderId: string },
  ): Promise<void>;

  abstract requestRejected(
    tx: Prisma.TransactionClient,
    notice: BookingDecisionNotice & { reason: WorkshopBookingRequestReason },
  ): Promise<void>;
}

@Injectable()
export class NoopOnlineBookingDecisionNotifier extends OnlineBookingDecisionNotifier {
  requestAccepted(): Promise<void> {
    return Promise.resolve();
  }

  requestRejected(): Promise<void> {
    return Promise.resolve();
  }
}
