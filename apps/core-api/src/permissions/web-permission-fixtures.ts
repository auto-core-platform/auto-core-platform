import { PERMISSION_CATALOGUE } from './permission-catalogue.js';
import { legacyAccess } from './permission-resolver.js';
import type { LegacyRole } from './operation-types.js';

const ROLES: readonly LegacyRole[] = [
  'OWNER',
  'ADMIN',
  'TECH',
  'SALES',
  'DEMO',
  'ACCOUNTING',
];

const HEADER =
  '// Generated from apps/core-api/src/permissions (legacy adapter). Do not edit.\n' +
  '// Regenerate: (cd apps/core-api && npx tsx --tsconfig tsconfig.json scripts/generate-web-permission-fixtures.ts)\n';

/** The permission identifier union the frontend types its predicates with. Type-only: nothing reaches the bundle. */
export function renderWebPermissionIds(): string {
  const ids = PERMISSION_CATALOGUE.map((entry) => entry.id).sort();
  return (
    HEADER +
    `export type PermissionId =\n${ids.map((id) => `  | '${id}'`).join('\n')}\n`
  );
}

/** Effective permissions per legacy role: the adapter of the e2e session bypass and the frontend test fixtures. */
export function renderWebRolePermissions(): string {
  const byRole = Object.fromEntries(
    ROLES.map((role) => [role, [...legacyAccess(role).permissions].sort()]),
  );
  return `${JSON.stringify(byRole, null, 2)}\n`;
}

/** German and English name per permission, for the role editor (AUT-871). */
export function renderWebPermissionLabels(): string {
  const labels = [...PERMISSION_CATALOGUE]
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map(({ id, label }) => [id, [label.de, label.en]]);
  return `${JSON.stringify(Object.fromEntries(labels), null, 2)}\n`;
}
