import type { Prisma, TyreSetEventType } from '@prisma/client';

/** Booking one of these events means the wheels left the staging place. */
const PLACING_EVENTS: readonly TyreSetEventType[] = [
  'CHECK_IN',
  'CHECK_OUT',
  'MOVED',
  'DISPOSED',
];

/** Closes the open prepared marks of a set when it is placed again (AUT-4198). */
export async function closePreparationsOnPlacing(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    tyreSetId: string;
    eventType: TyreSetEventType;
    userId: string | null;
    at: Date;
  },
): Promise<void> {
  if (!PLACING_EVENTS.includes(input.eventType)) return;
  await tx.tyreSetPreparation.updateMany({
    where: {
      tenant_id: input.tenantId,
      tyre_set_id: input.tyreSetId,
      unprepared_at: null,
    },
    data: { unprepared_at: input.at, unprepared_by_user_id: input.userId },
  });
}
