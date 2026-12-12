import type { RevenueGroup } from '@/api/types'

/** Active groups for a picker; the currently chosen group stays listed even once deactivated. */
export function selectableRevenueGroups(groups: RevenueGroup[], currentId: number | null): RevenueGroup[] {
  return groups.filter((group) => group.is_active || group.id === currentId)
}
