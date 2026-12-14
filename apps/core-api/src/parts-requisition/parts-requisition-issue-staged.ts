import { Prisma } from '@prisma/client';
import type { LedgerService } from '../inventory/ledger.service.js';
import { executeConsumeReservation } from './parts-requisition-lifecycle.helpers.js';

/**
 * Books the whole staged quantity of a part line out of the job tote (the "issue" / "received" step that lifts the
 * completion gate). Shared by the assigned mechanic and the back-office route; each checks its own access first.
 * Read before executeConsumeReservation takes its row locks: two concurrent taps end in a 409 ("exceeds staged")
 * from the consume guard, never in a double booking.
 */
export async function issueStagedLineQuantity(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    lineItemId: string;
    /** Set by the mechanic route: the line must belong to this task. */
    taskId?: string;
    ledger: LedgerService;
    nothingStaged: () => Error;
  },
): Promise<Prisma.Decimal> {
  const { tenantId, siteId, lineItemId, taskId, ledger, nothingStaged } =
    params;
  const staged = await tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: lineItemId,
      ...(taskId
        ? { workshop_task_line_item: { workshop_task_id: taskId } }
        : {}),
      quantity_staged: { gt: new Prisma.Decimal(0) },
    },
    select: { id: true, quantity_staged: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const [first] = staged;
  if (!first) {
    throw nothingStaged();
  }
  const total = staged.reduce(
    (sum, reservation) => sum.add(reservation.quantity_staged),
    new Prisma.Decimal(0),
  );
  await executeConsumeReservation(
    tx,
    tenantId,
    siteId,
    first.id,
    { quantity: total.toNumber() },
    ledger,
  );
  return total;
}
