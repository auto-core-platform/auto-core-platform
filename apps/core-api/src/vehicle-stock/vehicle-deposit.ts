import { UnprocessableEntityException } from '@nestjs/common';
import {
  PaymentMethod,
  Prisma,
  VehicleDepositStatus,
  type VehicleDeposit,
} from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import {
  lockFinanceSettings,
  lockFinanceSettingsAndAssertOpen,
} from '../finance/fiscal-lock.helpers.js';

/** AUT-4444: how a deposit can be paid. Credit and trade-in movements are no deposit. */
export const DEPOSIT_METHODS = [
  PaymentMethod.CASH,
  PaymentMethod.CARD,
  PaymentMethod.BANK_TRANSFER,
] as const;
export type DepositMethod = (typeof DEPOSIT_METHODS)[number];

/** What happens with a held deposit when its reservation ends without a sale. */
export const DEPOSIT_RESOLUTIONS = [
  VehicleDepositStatus.PAID_BACK,
  VehicleDepositStatus.CUSTOMER_CREDIT,
] as const;
export type DepositResolution = (typeof DEPOSIT_RESOLUTIONS)[number];

export const RESERVATION_DEPOSIT_METHOD_REQUIRED =
  'RESERVATION_DEPOSIT_METHOD_REQUIRED';
export const RESERVATION_DEPOSIT_RESOLUTION_REQUIRED =
  'RESERVATION_DEPOSIT_RESOLUTION_REQUIRED';
export const RESERVATION_DEPOSIT_DATE_IN_FUTURE =
  'RESERVATION_DEPOSIT_DATE_IN_FUTURE';

export function depositMethodRequired() {
  return new UnprocessableEntityException({
    code: RESERVATION_DEPOSIT_METHOD_REQUIRED,
    message: 'Record how the deposit was paid.',
  });
}

/** The reservation as the patch leaves it; `customerId` null means lifted. */
export type DepositIntent = {
  customerId: string | null;
  amount: number | null | undefined;
  method?: DepositMethod | null;
  receivedOn?: string | null;
  receiptNumber?: string | null;
  resolution?: DepositResolution | null;
};

type Scope = {
  tenantId: string;
  siteId: string;
  vehicleId: string;
  actorUserId: string | undefined;
};

const asDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** True when the held money does not stay on this reservation (lifted, other customer, or amount removed). */
function endsDeposit(held: VehicleDeposit, intent: DepositIntent): boolean {
  return held.customer_id !== intent.customerId || !intent.amount;
}

async function resolveHeld(
  tx: Prisma.TransactionClient,
  scope: Scope,
  held: VehicleDeposit,
  resolution: DepositResolution | null | undefined,
) {
  if (!resolution) {
    throw new UnprocessableEntityException({
      code: RESERVATION_DEPOSIT_RESOLUTION_REQUIRED,
      message: 'Say whether the deposit is paid back or kept as credit.',
    });
  }
  await tx.vehicleDeposit.updateMany({
    where: {
      id: held.id,
      tenant_id: scope.tenantId,
      status: VehicleDepositStatus.HELD,
    },
    data: {
      status: resolution,
      resolved_at: new Date(),
      resolved_by_user_id: scope.actorUserId ?? null,
    },
  });
}

/** The day the money came in; kept as recorded unless the patch names one, today for a new record. */
function receivedDay(held: VehicleDeposit | null, intent: DepositIntent) {
  const day =
    intent.receivedOn ??
    held?.received_on.toISOString().slice(0, 10) ??
    viennaToday();
  if (day > viennaToday()) {
    throw new UnprocessableEntityException({
      code: RESERVATION_DEPOSIT_DATE_IN_FUTURE,
      message: 'The deposit cannot be received in the future.',
    });
  }
  return asDay(day);
}

/** A bank transfer has no register receipt. */
function receiptOf(
  held: VehicleDeposit | null,
  intent: DepositIntent,
  method: PaymentMethod,
) {
  if (method === PaymentMethod.BANK_TRANSFER) return null;
  if (intent.receiptNumber === undefined) return held?.receipt_number ?? null;
  return intent.receiptNumber?.trim() || null;
}

/** Columns of the held deposit; method, date and receipt stay as recorded unless the patch names them. */
function depositColumns(
  held: VehicleDeposit | null,
  intent: DepositIntent,
  amount: number,
) {
  const method = intent.method ?? held?.method;
  if (!method) throw depositMethodRequired();
  return {
    amount: new Prisma.Decimal(amount),
    method,
    received_on: receivedDay(held, intent),
    receipt_number: receiptOf(held, intent, method),
  };
}

/**
 * A deposit taken before the payment type was recorded only gets the missing fact; amount and day stay, so no
 * money moves and a closed month does not block it.
 */
function completesUnknownType(
  held: VehicleDeposit | null,
  columns: ReturnType<typeof depositColumns>,
): boolean {
  return (
    held !== null &&
    held.method === null &&
    columns.amount.equals(held.amount) &&
    columns.received_on.getTime() === held.received_on.getTime()
  );
}

/** The day the money came in decides the period lock (AUT-2907), like for every payment. */
async function assertReceivedDayOpen(
  tx: Prisma.TransactionClient,
  scope: Scope,
  receivedOn: Date,
) {
  const site = await tx.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: { legal_entity_id: true },
  });
  await lockFinanceSettingsAndAssertOpen(
    tx,
    scope.tenantId,
    receivedOn,
    site?.legal_entity_id,
  );
}

async function writeHeld(
  tx: Prisma.TransactionClient,
  scope: Scope,
  held: VehicleDeposit | null,
  intent: DepositIntent & { customerId: string; amount: number },
) {
  const columns = depositColumns(held, intent, intent.amount);
  const unchanged =
    held &&
    columns.amount.equals(held.amount) &&
    columns.method === held.method &&
    columns.received_on.getTime() === held.received_on.getTime() &&
    columns.receipt_number === held.receipt_number;
  if (unchanged) return;
  if (!completesUnknownType(held, columns)) {
    await assertReceivedDayOpen(tx, scope, columns.received_on);
  }
  if (held) {
    await tx.vehicleDeposit.updateMany({
      where: {
        id: held.id,
        tenant_id: scope.tenantId,
        status: VehicleDepositStatus.HELD,
      },
      data: columns,
    });
    return;
  }
  await tx.vehicleDeposit.create({
    data: {
      ...columns,
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      vehicle_id: scope.vehicleId,
      customer_id: intent.customerId,
      received_by_user_id: scope.actorUserId ?? null,
    },
  });
}

export function findHeldDeposit(
  client: Pick<Prisma.TransactionClient, 'vehicleDeposit'>,
  tenantId: string,
  vehicleId: string,
) {
  return client.vehicleDeposit.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      status: VehicleDepositStatus.HELD,
    },
  });
}

/**
 * Keeps the deposit record in step with a reservation write. Returns what happened to the money that left the
 * reservation, or null when none did.
 */
export async function syncReservationDeposit(
  tx: Prisma.TransactionClient,
  scope: Scope,
  intent: DepositIntent,
): Promise<DepositResolution | null> {
  let held = await findHeldDeposit(tx, scope.tenantId, scope.vehicleId);
  let resolved: DepositResolution | null = null;
  if (held && endsDeposit(held, intent)) {
    await resolveHeld(tx, scope, held, intent.resolution);
    resolved = intent.resolution ?? null;
    held = null;
  }
  const { customerId, amount } = intent;
  if (customerId && amount) {
    await writeHeld(tx, scope, held, { ...intent, customerId, amount });
  }
  return resolved;
}

type DepositPatch = {
  reserved_for_customer_id?: string | null;
  reservation_deposit?: number | null;
  reservation_deposit_method?: DepositMethod | null;
  reservation_deposit_received_on?: string | null;
  reservation_deposit_receipt_number?: string | null;
  reservation_deposit_resolution?: DepositResolution;
};

/** A patch that records money takes the finance lock first, like every payment write. */
export async function lockForDeposit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  patch: DepositPatch,
) {
  if (patch.reservation_deposit) await lockFinanceSettings(tx, tenantId);
}

/** The reservation patch's deposit part; a patch that leaves the reservation alone leaves the deposit alone. */
export async function syncPatchDeposit(
  tx: Prisma.TransactionClient,
  scope: Scope,
  patch: DepositPatch,
): Promise<DepositResolution | null> {
  if (patch.reserved_for_customer_id === undefined) return null;
  return syncReservationDeposit(tx, scope, {
    customerId: patch.reserved_for_customer_id,
    amount: patch.reservation_deposit,
    method: patch.reservation_deposit_method,
    receivedOn: patch.reservation_deposit_received_on,
    receiptNumber: patch.reservation_deposit_receipt_number,
    resolution: patch.reservation_deposit_resolution,
  });
}

/** What the reservation dialog needs to prefill beside the amount on the vehicle. */
export function heldDepositFields(held: VehicleDeposit | null) {
  return {
    reservation_deposit_method: held?.method ?? null,
    reservation_deposit_received_on:
      held?.received_on.toISOString().slice(0, 10) ?? null,
    reservation_deposit_receipt_number: held?.receipt_number ?? null,
  };
}
