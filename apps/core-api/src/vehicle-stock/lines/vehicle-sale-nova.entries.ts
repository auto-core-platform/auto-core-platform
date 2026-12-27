import { Prisma, VehicleSaleLineType } from '@prisma/client';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { findNovaLine, readNovaInput } from './vehicle-sale-line.nova.js';
import type { findSaleLines } from './vehicle-sale-line.store.js';

/** AUT-4555: issuing an invoice with a NoVA line appends `PAID` with its amount to the car's history. */
export async function recordSaleNova(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    saleId: string;
    vehicleId: string;
    userId: string | null;
    lines: Awaited<ReturnType<typeof findSaleLines>>;
  },
): Promise<void> {
  const nova = findNovaLine(input.lines);
  if (nova?.line_type !== VehicleSaleLineType.NOVA) return;
  await tx.vehicleNovaEntry.create({
    data: {
      tenant_id: input.tenantId,
      vehicle_id: input.vehicleId,
      vehicle_sale_id: input.saleId,
      status: 'PAID',
      paid_on: new Date(`${viennaToday()}T00:00:00.000Z`),
      amount: nova.total_gross,
      source: 'OWN_SALE',
      reason: readNovaInput(nova).paid_reason ?? null,
      created_by_user_id: input.userId,
    },
  });
}
