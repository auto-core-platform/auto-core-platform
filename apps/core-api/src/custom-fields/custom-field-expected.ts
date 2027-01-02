/** The screens show a missing, null and '' value alike as an empty field. */
const comparable = (value: unknown) =>
  value === undefined || value === '' ? 'null' : JSON.stringify(value);

const same = (left: unknown, right: unknown) =>
  comparable(left) === comparable(right);

/**
 * Keys being written that no longer hold what the editor saw, unless they already hold the new value.
 * Keys without an expected value are not checked, so edits of different fields never block each other.
 */
export function conflictingCustomFieldKeys(
  stored: Record<string, unknown>,
  merged: Record<string, unknown>,
  incoming: Record<string, unknown>,
  expected: Record<string, unknown> | undefined,
): string[] {
  return Object.keys(expected ?? {}).filter(
    (key) =>
      Object.hasOwn(incoming, key) &&
      !same(stored[key], expected?.[key]) &&
      !same(stored[key], merged[key]),
  );
}
