import type { Access } from '@/access/access'
import type { Vendor } from '@/api/types'
import { TabsContent, TabsTrigger } from '@/components/ui/tabs'
import { canReadPurchaseOrder } from '@/features/actions/action-role-predicates'
import { ReturnRulesCard } from '../ReturnRulesCard'
import { VendorOrderingTab } from './VendorOrderingTab'

/** AUT-4579: the "Bestellweg" tab of the supplier page, which `?tab=ordering` opens. */
export function orderingTab(vendor: Vendor, access: Access, searchParams: URLSearchParams, label: string) {
  const requested = searchParams.get('tab')
  const show = canReadPurchaseOrder(access)
  const linkable = requested === 'brands' || requested === 'articles' || (requested === 'ordering' && show)
  return {
    initialTab: linkable ? requested : 'orders',
    /** Remounts the tabs when the address asks for another one, or for a new entry. */
    tabsKey: `${linkable ? requested : 'orders'}:${searchParams.get('add') ?? ''}`,
    trigger: show && <TabsTrigger value='ordering'>{label}</TabsTrigger>,
    content: show && (
      <TabsContent value='ordering' className='mt-4 space-y-4'>
        <VendorOrderingTab vendor={vendor} />
        <ReturnRulesCard vendor={vendor} />
      </TabsContent>
    ),
  }
}
