import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  assertNovaSite,
  NOVA_HISTORY_ORDER,
} from '../nova-status/vehicle-nova-status.helpers.js';
import {
  findNovaLine,
  isoDay,
  novaNeedsCheck,
  readNovaInput,
  type NovaBasisInput,
} from './vehicle-sale-line.nova.js';
import type { findSaleLines } from './vehicle-sale-line.store.js';

export const VEHICLE_SALE_NOVA_STANDARD_ONLY =
  'VEHICLE_SALE_NOVA_STANDARD_ONLY';
export const VEHICLE_SALE_NOVA_CHECK = 'VEHICLE_SALE_NOVA_CHECK';
export const VEHICLE_SALE_NOVA_PAID_CONFIRM = 'VEHICLE_SALE_NOVA_PAID_CONFIRM';
export const VEHICLE_SALE_NOVA_INCOMPLETE = 'VEHICLE_SALE_NOVA_INCOMPLETE';

export function novaStandardOnly(): ConflictException {
  return new ConflictException({
    code: VEHICLE_SALE_NOVA_STANDARD_ONLY,
    message: 'NoVA is only possible on a standard-VAT sale.',
  });
}

export function novaIncomplete(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: VEHICLE_SALE_NOVA_INCOMPLETE,
    message: 'Amount and source, or tax base and tax day, are required.',
  });
}

type CarRef = { tenantId: string; vehicleId: string };

/** Day and amount of the car's `PAID` status, or null. */
export async function findPaidNova(
  db: Pick<Prisma.TransactionClient, 'vehicleNovaEntry'>,
  { tenantId, vehicleId }: CarRef,
) {
  const latest = await db.vehicleNovaEntry.findFirst({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: NOVA_HISTORY_ORDER,
  });
  if (latest?.status !== 'PAID') return null;
  return {
    paid_on: latest.paid_on ? isoDay(latest.paid_on) : null,
    amount: latest.amount?.toFixed(2) ?? null,
  };
}

/** A car that already counts as paid needs a reason; it is no hard stop. */
export async function assertPaidNovaAcknowledged(
  db: Pick<Prisma.TransactionClient, 'vehicleNovaEntry'>,
  car: CarRef,
  reason: string | null | undefined,
): Promise<void> {
  if (reason?.trim()) return;
  if (!(await findPaidNova(db, car))) return;
  throw new UnprocessableEntityException({
    code: VEHICLE_SALE_NOVA_PAID_CONFIRM,
    message: 'NoVA is already paid for this car. Give a reason.',
  });
}

/** Before the invoice: an Austrian site, an unchanged basis and a confirmed double payment. */
export async function assertNovaIssuable(
  tx: Prisma.TransactionClient,
  ref: CarRef & { siteId: string },
  sale: Omit<NovaBasisInput, 'lines'>,
  lines: Awaited<ReturnType<typeof findSaleLines>>,
): Promise<void> {
  const nova = findNovaLine(lines);
  if (!nova) return;
  await assertNovaSite(tx, ref.tenantId, ref.siteId);
  if (novaNeedsCheck(nova, { ...sale, lines })) {
    throw new ConflictException({
      code: VEHICLE_SALE_NOVA_CHECK,
      message: 'Check the NoVA position before the invoice.',
    });
  }
  await assertPaidNovaAcknowledged(tx, ref, readNovaInput(nova).paid_reason);
}
