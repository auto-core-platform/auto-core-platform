import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** AUT-4526: accounting, admins and owners change the setting; everyone else reads it. */
export function useCanEditCollectiveBilling(): boolean {
  return can(useAccess(), 'customer.collective_billing.update')
}
