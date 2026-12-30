import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { customerNameWithContact } from '../common/format/customer-name.js';
import type { Prisma, TyreSet } from '@prisma/client';

/** AUT-4161: who a set belongs to versus who it is handled for. */

/** The set's vehicle now has another holder than the set's customer. */
export function hasOtherHolder(
  setCustomerId: string,
  holderId: string | null | undefined,
): boolean {
  return holderId != null && holderId !== setCustomerId;
}

/**
 * A check-out for another customer than the set's owner needs `confirmed`. The reference is the customer of the
 * named order, without an order the current holder of the set's vehicle.
 */
export async function assertOtherOwnerConfirmed(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    set: Pick<TyreSet, 'customer_id' | 'vehicle_id' | 'site_id'>;
    workshopOrderId: string | undefined;
    confirmed: boolean | undefined;
  },
): Promise<void> {
  if (input.confirmed) return;
  const reference = await referenceCustomerId(tx, input);
  if (reference == null || reference === input.set.customer_id) return;
  throw new UnprocessableEntityException({ code: 'TYRE_SET_OTHER_OWNER' });
}

async function referenceCustomerId(
  tx: Prisma.TransactionClient,
  input: Parameters<typeof assertOtherOwnerConfirmed>[1],
): Promise<string | null | undefined> {
  const { tenantId, set, workshopOrderId } = input;
  if (workshopOrderId) {
    const order = await tx.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: tenantId,
        site_id: set.site_id,
      },
      select: { customer_id: true },
    });
    return order?.customer_id;
  }
  if (!set.vehicle_id) return null;
  const vehicle = await tx.vehicle.findFirst({
    where: { id: set.vehicle_id, tenant_id: tenantId },
    select: { customer_id: true },
  });
  return vehicle?.customer_id;
}

/**
 * Writes the new owner and the history entry that names both, in the caller's transaction. A marked disposal
 * ends with it: the new owner has not agreed (AUT-4168).
 */
export async function reassignTyreSetOwner(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    tyreSetId: string;
    fromCustomerId: string;
    toCustomerId: string;
    userId: string | null;
    occurredAt: Date;
  },
): Promise<void> {
  const updated = await tx.tyreSet.updateMany({
    where: {
      id: input.tyreSetId,
      tenant_id: input.tenantId,
      site_id: input.siteId,
      customer_id: input.fromCustomerId,
    },
    // The new owner was never told anything about these tyres (AUT-4196).
    data: { customer_id: input.toCustomerId, customer_informed_at: null },
  });
  if (updated.count === 0) {
    throw new ConflictException({ code: 'TYRE_SET_STATE_CHANGED' });
  }
  await tx.tyreSetDisposal.updateMany({
    where: {
      tenant_id: input.tenantId,
      tyre_set_id: input.tyreSetId,
      state: 'PENDING',
    },
    data: {
      state: 'CANCELLED',
      closed_at: input.occurredAt,
      closed_by_user_id: input.userId,
    },
  });
  await tx.tyreSetEvent.create({
    data: {
      tenant_id: input.tenantId,
      tyre_set_id: input.tyreSetId,
      event_type: 'OWNER_CHANGED',
      occurred_at: input.occurredAt,
      from_customer_id: input.fromCustomerId,
      to_customer_id: input.toCustomerId,
      created_by_user_id: input.userId,
    },
  });
}

type OwnerChangeEvent = {
  id: string;
  from_customer_id?: string | null;
  to_customer_id?: string | null;
};

/** Both names of each owner change, keyed by event id. Callers without `customer.read` must not call this. */
export async function loadOwnerChangeNames(
  prisma: Pick<Prisma.TransactionClient, 'customer'>,
  tenantId: string,
  events: OwnerChangeEvent[],
): Promise<Map<string, { previousOwnerName: string; newOwnerName: string }>> {
  const changes = events.filter(
    (event) => event.from_customer_id && event.to_customer_id,
  );
  if (changes.length === 0) return new Map();
  const customers = await prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      id: {
        in: changes.flatMap((event) => [
          event.from_customer_id as string,
          event.to_customer_id as string,
        ]),
      },
    },
    select: {
      id: true,
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  });
  const names = new Map(
    customers.map((c) => [c.id, customerNameWithContact(c)]),
  );
  return new Map(
    changes.map((event) => [
      event.id,
      {
        previousOwnerName: names.get(event.from_customer_id as string) ?? '',
        newOwnerName: names.get(event.to_customer_id as string) ?? '',
      },
    ]),
  );
}
