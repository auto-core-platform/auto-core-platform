import type { Access } from '@/access/access'
import type { Vendor } from '@/api/types'
import { TabsContent, TabsTrigger } from '@/components/ui/tabs'
import { canReadPurchaseOrder } from '@/features/actions/action-role-predicates'
import { VendorOrderingTab } from './VendorOrderingTab'

/** AUT-4579: the "Bestellweg" tab of the supplier page, which `?tab=ordering` opens. */
export function orderingTab(vendor: Vendor, access: Access, requested: string | null, label: string) {
  const show = canReadPurchaseOrder(access)
  const linkable = requested === 'brands' || (requested === 'ordering' && show)
  return {
    initialTab: linkable ? requested : 'orders',
    trigger: show && <TabsTrigger value='ordering'>{label}</TabsTrigger>,
    content: show && (
      <TabsContent value='ordering' className='mt-4'>
        <VendorOrderingTab vendor={vendor} />
      </TabsContent>
    ),
  }
}
