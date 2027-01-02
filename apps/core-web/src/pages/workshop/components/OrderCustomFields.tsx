import { useQueryClient } from '@tanstack/react-query'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { workshopKeys } from '@/api/workshop/keys'
import { useUpdateWorkshopOrder } from '@/api/workshop/order-mutations'
import { CustomFieldsSection } from '@/components/custom-fields/CustomFieldsSection'
import { saveCustomFieldValue } from '@/components/custom-fields/save-custom-field'
import { isWorkshopOrderLockedStatus } from '@/features/actions/action-role-predicates'

/** The API refuses changes of an invoiced, cancelled or finished preparation order. */
function isOrderClosed(order: WorkshopOrder) {
  return isWorkshopOrderLockedStatus(order.status) || (order.purpose === 'STOCK_PREP' && order.status === 'COMPLETED')
}

/** "Eigene Felder" of the order (AUT-4284): hidden when the tenant has no order field. */
export function OrderCustomFields({ order }: { order: WorkshopOrder }) {
  const client = useQueryClient()
  const update = useUpdateWorkshopOrder()
  const mayUpdate = can(useAccess(), 'workshop.order.update')
  const queryKey = workshopKeys.order(order.id)
  return (
    <CustomFieldsSection
      entity="WORKSHOP_ORDER"
      className="border-t-0 px-4 pb-3"
      values={order.custom_fields}
      readOnly={!mayUpdate || isOrderClosed(order)}
      onReload={() => client.refetchQueries({ queryKey, exact: true }, { throwOnError: true })}
      onSaveField={(key, value, seen) =>
        saveCustomFieldValue<WorkshopOrder>({
          client,
          queryKey,
          key,
          value,
          send: () =>
            update.mutateAsync({ id: order.id, custom_fields: { [key]: value }, expectedCustomFields: { [key]: seen } }),
        })
      }
    />
  )
}
