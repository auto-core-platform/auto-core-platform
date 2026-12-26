import { Prisma, VehiclePartyRole, VehicleRecordSource } from '@prisma/client';
import {
  addPartyInTx,
  type PartyWriteContext,
} from '../../vehicle/vehicle-party.writer.js';
import { dayToDate } from '../../vehicle/vehicle-party-date.util.js';

export type LeasingParties = {
  companyId: string;
  driverId: string;
  contractNumber: string | null;
  contractEndsOn: Date | null;
};

const ROLES = [VehiclePartyRole.LEASING, VehiclePartyRole.DRIVER];

/** Ends the running leasing and driver rows of the vehicle; a row that started today is removed instead. */
export async function endLeasingPartiesInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
): Promise<void> {
  const today = dayToDate(ctx.today) as Date;
  const where = {
    tenant_id: ctx.tenantId,
    vehicle_id: vehicleId,
    role: { in: ROLES },
    OR: [{ valid_to: null }, { valid_to: { gt: today } }],
  };
  await tx.vehicleParty.deleteMany({
    where: {
      ...where,
      AND: [{ valid_from: { gte: today } }],
    },
  });
  await tx.vehicleParty.updateMany({ where, data: { valid_to: today } });
}

/**
 * The car of a leasing sale gets the leasing company and the driver with their roles. The contract number and
 * the end of the contract stay on the leasing row, so sales can call before the end.
 */
export async function writeLeasingPartiesInTx(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  vehicleId: string,
  leasing: LeasingParties,
): Promise<void> {
  await endLeasingPartiesInTx(tx, ctx, vehicleId);
  const endsOn = leasing.contractEndsOn?.toISOString().slice(0, 10) ?? null;
  const base = {
    valid_from: ctx.today,
    source: VehicleRecordSource.MANUAL,
  };
  await addPartyInTx(tx, ctx, vehicleId, {
    ...base,
    customer_id: leasing.companyId,
    role: VehiclePartyRole.LEASING,
    valid_to: endsOn && endsOn > ctx.today ? endsOn : null,
    notes: leasing.contractNumber,
  });
  await addPartyInTx(tx, ctx, vehicleId, {
    ...base,
    customer_id: leasing.driverId,
    role: VehiclePartyRole.DRIVER,
    valid_to: null,
    notes: null,
  });
}

/** Writes the leasing roles of a finalized sale; a sale that is not leased changes nothing. */
export async function writeSaleLeasingParties(
  tx: Prisma.TransactionClient,
  ctx: PartyWriteContext,
  sale: {
    vehicle_id: string;
    customer_id: string;
    financing?: {
      driver_customer_id: string | null;
      contract_number: string | null;
      contract_ends_on: Date | null;
    } | null;
  },
): Promise<void> {
  const driverId = sale.financing?.driver_customer_id;
  if (!driverId) return;
  await writeLeasingPartiesInTx(tx, ctx, sale.vehicle_id, {
    companyId: sale.customer_id,
    driverId,
    contractNumber: sale.financing?.contract_number ?? null,
    contractEndsOn: sale.financing?.contract_ends_on ?? null,
  });
}
