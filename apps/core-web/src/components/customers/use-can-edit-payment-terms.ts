import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** AUT-2827: accounting, admins and owners change payment terms; everyone else reads them. */
export function useCanEditPaymentTerms(): boolean {
  return can(useAccess(), 'customer.payment_terms.update')
}
