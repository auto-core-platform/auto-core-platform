import type { Prisma } from '@prisma/client';

type BoundExecuteRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/**
 * AUT-3188: serializes task completions of one order until commit, so the later one reads the earlier
 * task as DONE (READ COMMITTED) and completes the order. Take it after the task row lock and before
 * reading sibling tasks. It is an advisory lock, not an order row lock: line writers lock the order row
 * before the task rows, which would deadlock with a completion holding its task row.
 */
export async function lockOrderForTaskCompletion(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as BoundExecuteRaw;
  const key = `workshop_order_completion:${tenantId}:${orderId}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}
