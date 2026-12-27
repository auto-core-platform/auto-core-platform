import type { Prisma } from '@prisma/client';
import { transferChanged } from './stock-transfer-errors.js';

export type TransferLineChange = {
  lineId: string;
  guard: Prisma.StockTransferLineWhereInput;
  data: Prisma.StockTransferLineUncheckedUpdateManyInput;
};

/**
 * Applies guarded line updates with one updateMany per distinct guard and data, so lines with equal values share a
 * statement. A stale count names the first line of its group; the whole transaction rolls back either way.
 */
export async function updateTransferLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transferId: string,
  changes: TransferLineChange[],
  staleMessage: (lineId: string) => string,
): Promise<void> {
  const groups = new Map<string, TransferLineChange[]>();
  for (const change of changes) {
    const key = JSON.stringify([change.guard, change.data]);
    groups.set(key, [...(groups.get(key) ?? []), change]);
  }
  for (const group of groups.values()) {
    const result = await tx.stockTransferLine.updateMany({
      where: {
        tenant_id: tenantId,
        transfer_id: transferId,
        id: { in: group.map((change) => change.lineId) },
        ...group[0].guard,
      },
      data: group[0].data,
    });
    if (result.count !== group.length) {
      throw transferChanged(staleMessage(group[0].lineId));
    }
  }
}
