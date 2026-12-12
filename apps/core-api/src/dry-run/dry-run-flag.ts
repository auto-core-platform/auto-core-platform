export type DryRunFlag = 'on' | 'off' | 'invalid';

function parseDryRunString(value: string): DryRunFlag {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return 'on';
  if (normalized === 'false' || normalized === '0' || normalized === '') {
    return 'off';
  }
  return 'invalid';
}

function parseDryRunScalar(value: unknown): DryRunFlag {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'string') return parseDryRunString(value);
  return 'invalid';
}

/**
 * Fail-closed parse of a dry-run flag from a query parameter or header.
 * Unknown values are `invalid` so a malformed flag never executes a real write.
 */
export function parseDryRunFlag(value: unknown): DryRunFlag {
  if (value === undefined) return 'off';
  if (!Array.isArray(value)) return parseDryRunScalar(value);

  const flags = new Set(value.map(parseDryRunScalar));
  if (flags.size === 1) {
    const [only] = flags;
    if (only) return only;
  }
  return 'invalid';
}
