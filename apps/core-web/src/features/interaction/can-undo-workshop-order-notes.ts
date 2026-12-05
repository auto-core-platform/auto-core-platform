import type { Access } from '@/access/access'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'

export function canUndoWorkshopOrderNotes(access: Access | null | undefined): boolean {
  return canManageWorkshopTasks(access)
}
