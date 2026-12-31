import type { CollectionContactOutcome } from '@prisma/client';
import {
  personName,
  personNameUserSelect,
} from '../../common/format/person-name.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** Ids per `in` list, well below the bind-parameter limit. */
const ID_CHUNK = 1000;

export type ReceivableContactView = {
  outcome: CollectionContactOutcome;
  note: string | null;
  followUpOn: string | null;
  createdAt: string;
  actorName: string | null;
};

export type CustomerReach = {
  phone: string | null;
  email: string | null;
  lastContact: ReceivableContactView | null;
};

export function receivableContactSelect(tenantId: string) {
  return {
    customer_id: true,
    outcome: true,
    note: true,
    follow_up_on: true,
    created_at: true,
    actor_member: {
      select: {
        tenant_id: true,
        user: { select: personNameUserSelect(tenantId) },
      },
    },
  } as const;
}

type ContactRow = {
  outcome: CollectionContactOutcome;
  note: string | null;
  follow_up_on: Date | null;
  created_at: Date;
  actor_member: {
    tenant_id: string;
    user: Parameters<typeof personName>[0];
  } | null;
};

export function toReceivableContactView(
  row: ContactRow,
): ReceivableContactView {
  const member = row.actor_member;
  return {
    outcome: row.outcome,
    note: row.note,
    followUpOn: row.follow_up_on?.toISOString().slice(0, 10) ?? null,
    createdAt: row.created_at.toISOString(),
    actorName: member ? personName(member.user, member.tenant_id) : null,
  };
}

/** The latest contact per customer; only customers that were contacted are in the map. */
async function latestContacts(
  prisma: PrismaService,
  tenantId: string,
  customerIds: readonly string[],
): Promise<Map<string, ReceivableContactView>> {
  const latest = new Map<string, ReceivableContactView>();
  for (let i = 0; i < customerIds.length; i += ID_CHUNK) {
    const rows = await prisma.customerCollectionContact.findMany({
      where: {
        tenant_id: tenantId,
        customer_id: { in: customerIds.slice(i, i + ID_CHUNK) },
      },
      distinct: ['customer_id'],
      orderBy: [{ customer_id: 'asc' }, { created_at: 'desc' }, { id: 'desc' }],
      select: receivableContactSelect(tenantId),
    });
    for (const row of rows) {
      latest.set(row.customer_id, toReceivableContactView(row));
    }
  }
  return latest;
}

/** Phone, e-mail and last contact of the customers of one page of the customer list. */
export async function loadCustomerReach(
  prisma: PrismaService,
  tenantId: string,
  customerIds: readonly string[],
): Promise<Map<string, CustomerReach>> {
  const [customers, contacts] = await Promise.all([
    prisma.customer.findMany({
      where: { tenant_id: tenantId, id: { in: [...customerIds] } },
      select: { id: true, phone: true, email: true },
    }),
    latestContacts(prisma, tenantId, customerIds),
  ]);
  return new Map(
    customers.map((customer) => [
      customer.id,
      {
        phone: customer.phone?.trim() || null,
        email: customer.email?.trim() || null,
        lastContact: contacts.get(customer.id) ?? null,
      },
    ]),
  );
}

/** "Wiedervorlage fällig": the latest contact of the customer has a resubmission day of today or earlier. */
export async function filterByFollowUpDue<T extends { customerId: string }>(
  prisma: PrismaService,
  tenantId: string,
  items: T[],
  followUpDue: boolean | undefined,
  today: string,
): Promise<T[]> {
  if (!followUpDue) return items;
  const contacts = await latestContacts(prisma, tenantId, [
    ...new Set(items.map((item) => item.customerId)),
  ]);
  return items.filter((item) => {
    const day = contacts.get(item.customerId)?.followUpOn;
    return Boolean(day) && day! <= today;
  });
}
