import { formatTenantMemberRole } from '@/lib/i18n'

/** System roles are named by their key in the user's language; custom roles keep their own name. */
export function roleName(role: { name: string; systemKey: string | null }): string {
  return role.systemKey ? formatTenantMemberRole(role.systemKey as never) : role.name
}
