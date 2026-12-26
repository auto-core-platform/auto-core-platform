import { VehiclePartyRole, type Prisma } from '@prisma/client';
import { dateToDay, dayToDate } from './vehicle-party-date.util.js';
import { activeOnDay } from './vehicle-party.query.js';
import { PARTY_CUSTOMER_SUMMARY } from './vehicle-persistence.service.js';
import { PAYER_PARTY_ROLES } from '../invoices/payer/order-payer.js';

/**
 * AUT-4697: cars whose active payer (BILL_TO or LEASING on `today`) started before the present owner, so it may
 * belong to an earlier one. An owner without a start day says nothing and is skipped.
 *
 * shortcut: one query over every car with an active payer, compared in memory (Prisma cannot compare two rows);
 * page it when a tenant outgrows that.
 */
export async function findOldPayers(
  db: Pick<Prisma.TransactionClient, 'vehicleParty'>,
  tenantId: string,
  today: string,
) {
  const active = activeOnDay(dayToDate(today) as Date);
  const rows = await db.vehicleParty.findMany({
    where: { tenant_id: tenantId, role: { in: PAYER_PARTY_ROLES }, ...active },
    include: {
      customer: PARTY_CUSTOMER_SUMMARY,
      vehicle: {
        select: {
          id: true,
          plate: true,
          make: true,
          model: true,
          parties: {
            where: { role: VehiclePartyRole.OWNER, ...active },
            select: {
              valid_from: true,
              customer: PARTY_CUSTOMER_SUMMARY,
            },
          },
        },
      },
    },
    orderBy: [{ vehicle_id: 'asc' }, { id: 'asc' }],
  });
  return rows.flatMap((row) => {
    const owner = row.vehicle.parties[0];
    const ownerSince = dateToDay(owner?.valid_from ?? null);
    const payerSince = dateToDay(row.valid_from);
    if (!ownerSince || (payerSince !== null && payerSince >= ownerSince)) {
      return [];
    }
    return [
      {
        party_id: row.id,
        vehicle_id: row.vehicle_id,
        plate: row.vehicle.plate,
        make: row.vehicle.make,
        model: row.vehicle.model,
        role: row.role,
        payer: row.customer,
        payer_since: payerSince,
        owner: owner.customer,
        owner_since: ownerSince,
      },
    ];
  });
}
