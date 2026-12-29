import type { Access } from '@/access/access'
import type { Vendor } from '@/api/types'
import { TabsContent, TabsTrigger } from '@/components/ui/tabs'
import { canReadPurchaseOrder } from '@/features/actions/action-role-predicates'
import { ReturnRulesCard } from '../ReturnRulesCard'
import { VendorOrderingTab } from './VendorOrderingTab'

/** AUT-4579: the "Bestellweg" tab of the supplier page. `?tab=` names the open tab of the page (AUT-3728). */
export function orderingTab(vendor: Vendor, access: Access, searchParams: URLSearchParams, label: string) {
  const requested = searchParams.get('tab')
  const show = canReadPurchaseOrder(access)
  const tabs = ['orders', 'invoices', 'brands', 'articles', ...(show ? ['ordering'] : [])]
  return {
    activeTab: requested && tabs.includes(requested) ? requested : 'orders',
    /** Remounts the tabs when the address asks for a new entry. */
    tabsKey: searchParams.get('add') ?? '',
    trigger: show && <TabsTrigger value='ordering'>{label}</TabsTrigger>,
    content: show && (
      <TabsContent value='ordering' className='mt-4 space-y-4'>
        <VendorOrderingTab vendor={vendor} />
        <ReturnRulesCard vendor={vendor} />
      </TabsContent>
    ),
  }
}
