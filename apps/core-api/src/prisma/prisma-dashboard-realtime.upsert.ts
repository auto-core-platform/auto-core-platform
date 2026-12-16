import { toPrismaDelegateKey } from './prisma-delegate.js';

type ExistenceDelegate = {
  findUnique?: (args: {
    where: unknown;
    select: { id: boolean };
  }) => Promise<unknown>;
  findFirst?: (args: {
    where: unknown;
    select: { id: boolean };
  }) => Promise<unknown>;
};

/**
 * Reports whether an upsert's `where` already matches a row, so the realtime event says CREATED
 * or UPDATED. Must run before the upsert query, which changes the answer.
 */
export async function upsertTargetExists(
  ctx: Record<string, unknown>,
  model: string,
  where: unknown,
): Promise<boolean> {
  const delegateKey = toPrismaDelegateKey(model);
  const modelDelegate = (ctx[delegateKey] ?? ctx[model]) as
    ExistenceDelegate | undefined;
  // An upsert `where` is a unique selector (possibly a compound key), which only `findUnique` accepts.
  const find = modelDelegate?.findUnique ?? modelDelegate?.findFirst;
  if (typeof find !== 'function') {
    return false;
  }

  const existing = await find.call(modelDelegate, {
    where,
    select: { id: true },
  });
  return Boolean(existing);
}
