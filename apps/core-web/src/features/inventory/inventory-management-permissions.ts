import { can, type Access } from '@/access/access'

export function canManageInventoryItems(access: Access | null | undefined): boolean {
  return can(access, 'stock.item.update')
}
