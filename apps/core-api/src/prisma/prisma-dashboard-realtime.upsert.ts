import { toPrismaDelegateKey } from './prisma-delegate.js';

type ExistenceDelegate = {
  findFirst?: (args: {
    where: unknown;
    select: { id: boolean };
  }) => Promise<unknown>;
};

const FILTER_OPERATORS = new Set([
  'equals',
  'in',
  'notIn',
  'not',
  'lt',
  'lte',
  'gt',
  'gte',
  'contains',
  'startsWith',
  'endsWith',
  'mode',
  'is',
  'isNot',
  'some',
  'every',
  'none',
  'AND',
  'OR',
  'NOT',
]);

function isCompoundKeyValue(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    return false;
  }
  return Object.keys(value).every((key) => !FILTER_OPERATORS.has(key));
}

/**
 * An upsert `where` is a unique selector and may name a compound key (`tenant_id_year: { tenant_id, year }`), which
 * `findFirst` rejects. The compound key is spread into its fields, which `findFirst` accepts.
 */
export function flattenUniqueWhere(where: unknown): unknown {
  if (!where || typeof where !== 'object') {
    return where;
  }
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(where)) {
    if (isCompoundKeyValue(value)) {
      Object.assign(flat, value);
    } else {
      flat[key] = value;
    }
  }
  return flat;
}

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
  if (typeof modelDelegate?.findFirst !== 'function') {
    return false;
  }

  const existing = await modelDelegate.findFirst({
    where: flattenUniqueWhere(where),
    select: { id: true },
  });
  return Boolean(existing);
}
