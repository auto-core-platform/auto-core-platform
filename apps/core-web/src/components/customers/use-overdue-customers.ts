import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemOverdueFlags, type LegacyOpenItemOverdueCustomer } from '@/api/useLegacyOpenItems'
import { canSeeLegacyOverdueFlagAtIntake } from '@/lib/legacy-open-items-access'

/** Which customers of a hit list get the payment hint, loaded in one request for the whole list. */
export function useOverdueCustomers(customerIds: readonly (string | undefined)[]): ReadonlyMap<string, LegacyOpenItemOverdueCustomer> {
  const access = useAccess()
  const ids = [...new Set(customerIds.filter((id): id is string => Boolean(id)))].sort()
  const flags = useLegacyOpenItemOverdueFlags(ids, canSeeLegacyOverdueFlagAtIntake(access))
  return new Map(flags.data?.customers.map((customer) => [customer.customer_id, customer]))
}
