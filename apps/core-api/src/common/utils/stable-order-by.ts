/**
 * Sort order of a paged list: `id` as the unique last key. Without it, rows with equal
 * values change places between two OFFSET pages, so some repeat and others never show (AUT-4017).
 */
export function withIdTieBreak<T extends object>(
  orderBy: T | readonly T[] | undefined,
): Array<T | { id: 'asc' }> {
  const keys = ([] as T[]).concat(orderBy ?? []);
  return keys.some((key) => 'id' in key) ? keys : [...keys, { id: 'asc' }];
}
