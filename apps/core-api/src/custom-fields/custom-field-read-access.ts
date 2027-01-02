import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/**
 * Whether the role holds `custom_field.definition.read`. Without it custom fields are neither shown nor
 * searched, so a search must not reveal a label or value through a hit (AUT-3527).
 */
export function mayReadCustomFields(role: string | null | undefined): boolean {
  return (
    legacyAccessOfRole(role).permissions.has('custom_field.definition.read') ||
    TenantContextStorage.getCustomRolePermissions().has(
      'custom_field.definition.read',
    )
  );
}
