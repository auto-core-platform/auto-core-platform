import { FollowUpSubjectType } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { buildActivityKeysetClause } from './customer-activity.cursor.js';
import type {
  CustomerActivityItem,
  CustomerActivitySourceAdapter,
} from './customer-activity.types.js';

const actorSelect = {
  select: {
    user: { select: { firstName: true, lastName: true, email: true } },
  },
} as const;

const vehicleSelect = {
  select: { id: true, make: true, model: true, plate: true },
} as const;

type Actor = {
  user: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  };
} | null;

type ContactedVehicle = {
  make: string;
  model: string;
  plate: string | null;
};

function actorName(actor: Actor): string | null {
  if (!actor) return null;
  const { firstName, lastName, email } = actor.user;
  return [firstName, lastName].filter(Boolean).join(' ').trim() || email;
}

function contactSummary(row: {
  outcome: string | null;
  note: string | null;
  follow_up_on: Date | null;
  actor_member: Actor;
}) {
  return {
    outcome: row.outcome,
    note: row.note,
    follow_up_on: row.follow_up_on?.toISOString().slice(0, 10) ?? null,
    actor_name: actorName(row.actor_member),
  };
}

function vehicleTitle(vehicle: ContactedVehicle): string {
  const name = `${vehicle.make} ${vehicle.model}`;
  return vehicle.plate ? `${name} (${vehicle.plate})` : name;
}

/**
 * Pickerl contacts with this customer (AUT-3671). The log keeps the keeper of the time of the contact,
 * so a later keeper of the vehicle does not see them.
 */
export function createPickerlContactAdapter(
  prisma: PrismaService,
): CustomerActivitySourceAdapter {
  return {
    type: 'pickerl_contact',
    isPermitted: (access) => access.permissions.has('vehicle.pickerl.read'),
    async fetchItems(ctx, cursor, take): Promise<CustomerActivityItem[]> {
      const keyset = buildActivityKeysetClause(
        'contacted_at',
        'pickerl_contact',
        cursor,
      );
      const rows = await prisma.pickerlContactLog.findMany({
        where: {
          tenant_id: ctx.tenantId,
          customer_id: ctx.customerId,
          ...(keyset ? { AND: [keyset] } : {}),
        },
        orderBy: [{ contacted_at: 'desc' }, { id: 'desc' }],
        take,
        select: {
          id: true,
          contacted_at: true,
          channel: true,
          outcome: true,
          note: true,
          follow_up_on: true,
          actor_member: actorSelect,
          vehicle: vehicleSelect,
        },
      });
      return rows.map((row) => ({
        id: row.id,
        type: 'pickerl_contact',
        occurred_at: row.contacted_at.toISOString(),
        title: vehicleTitle(row.vehicle),
        ref_id: row.vehicle.id,
        ref_link: `/vehicles/${row.vehicle.id}`,
        summary: { channel: row.channel, ...contactSummary(row) },
      }));
    },
  };
}

/** Gewährleistung follow-ups of the sales this customer bought (AUT-3671). */
export function createWarrantyFollowUpAdapter(
  prisma: PrismaService,
): CustomerActivitySourceAdapter {
  return {
    type: 'warranty_follow_up',
    isPermitted: (access) =>
      access.permissions.has('vehicle_stock.gewaehrleistung.read'),
    async fetchItems(ctx, cursor, take): Promise<CustomerActivityItem[]> {
      const keyset = buildActivityKeysetClause(
        'created_at',
        'warranty_follow_up',
        cursor,
      );
      const rows = await prisma.followUpEntry.findMany({
        where: {
          tenant_id: ctx.tenantId,
          subject_type: FollowUpSubjectType.GEWAEHRLEISTUNG_SALE,
          vehicle_sale: {
            customer_id: ctx.customerId,
            site_id: { in: [...ctx.authorizedSiteIds] },
          },
          ...(keyset ? { AND: [keyset] } : {}),
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take,
        select: {
          id: true,
          created_at: true,
          outcome: true,
          note: true,
          follow_up_on: true,
          actor_member: actorSelect,
          vehicle_sale: { select: { id: true, vehicle: vehicleSelect } },
        },
      });
      return rows.flatMap((row) => {
        const sale = row.vehicle_sale;
        if (!sale) return [];
        return [
          {
            id: row.id,
            type: 'warranty_follow_up' as const,
            occurred_at: row.created_at.toISOString(),
            title: vehicleTitle(sale.vehicle),
            ref_id: sale.id,
            ref_link: `/vehicle-stock/sales/${sale.id}`,
            summary: contactSummary(row),
          },
        ];
      });
    },
  };
}
