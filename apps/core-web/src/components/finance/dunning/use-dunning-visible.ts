import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'

/** Dunning marks (columns, filters, cards) exist only while the tenant has dunning on and the member may read it. */
export function useDunningVisible(): boolean {
  const enabled = useAuthSession().data?.dunningEnabled === true
  const access = useAccess()
  return enabled && can(access, 'finance.dunning.read')
}
