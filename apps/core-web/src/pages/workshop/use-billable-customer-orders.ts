import { useWorkshopOrders } from '@/api/workshop'

/** Without `statuses` the API lists only running orders; a completed, not yet invoiced one can still be billed. */
const BILLABLE_ORDER_STATUSES = 'SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED'

/** The customer's orders a loaner that is out or coming back can still be billed on. */
export function useBillableCustomerOrders(customerId: string | undefined) {
  const { data, isLoading } = useWorkshopOrders(
    customerId
      ? {
          page: 1,
          pageSize: 50,
          filters: [
            { field: 'customer_id', value: customerId },
            { field: 'statuses', value: BILLABLE_ORDER_STATUSES },
          ],
        }
      : undefined,
    { enabled: Boolean(customerId), exactFilterMap: { customer_id: 'customerId', statuses: 'statuses' } },
  )
  return { orders: customerId ? (data?.data ?? []) : [], loading: isLoading }
}
