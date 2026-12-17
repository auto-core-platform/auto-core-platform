/**
 * MCP output hygiene (AUT-2568): MCP answers carry explicit projections, never raw
 * database rows. Internal tenant keys never leave the MCP boundary.
 */

/** Keys that identify the tenant; they are internal and never part of an MCP answer. */
const INTERNAL_TENANT_KEYS: ReadonlySet<string> = new Set([
  'tenant_id',
  'tenantId',
]);

/** A location as a link inside another record: identity, code, name and type only. */
export function projectLocationLink(
  location: { id: string; code: string; name: string; type: string } | null,
): { id: string; code: string; name: string; type: string } | null {
  if (!location) {
    return null;
  }
  return {
    id: location.id,
    code: location.code,
    name: location.name,
    type: location.type,
  };
}

/** Last line of defence: removes tenant keys from any nested object or array. */
export function stripInternalTenantKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripInternalTenantKeys);
  }
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    return value;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !INTERNAL_TENANT_KEYS.has(key))
    .map(([key, child]) => [key, stripInternalTenantKeys(child)] as const);
  return Object.fromEntries(entries);
}
