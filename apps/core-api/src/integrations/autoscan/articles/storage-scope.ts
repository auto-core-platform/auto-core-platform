/** A storage location as the scope walk needs it. */
export type ScopeLocation = {
  id: string;
  parent_id: string | null;
};

/**
 * Ids of the root and every location below it (ADR-0044 section 3). Without a root the whole site is in scope.
 * Cycles cannot occur in the hierarchy, but the walk still visits each id once.
 */
export function collectScopeIds(
  locations: readonly ScopeLocation[],
  rootId: string | null,
): Set<string> {
  if (!rootId) {
    return new Set(locations.map((l) => l.id));
  }
  const children = new Map<string, string[]>();
  for (const location of locations) {
    if (location.parent_id) {
      const list = children.get(location.parent_id) ?? [];
      list.push(location.id);
      children.set(location.parent_id, list);
    }
  }
  const scope = new Set<string>();
  const queue = [rootId];
  for (const id of queue) {
    if (!scope.has(id)) {
      scope.add(id);
      queue.push(...(children.get(id) ?? []));
    }
  }
  return scope;
}
