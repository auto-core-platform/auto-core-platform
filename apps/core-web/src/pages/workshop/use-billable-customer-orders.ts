import { useWorkshopOrders } from '@/api/workshop'

/** The customer's orders a loaner that is out or coming back can still be billed on. */
export function useBillableCustomerOrders(customerId: string | undefined) {
  const { data, isLoading } = useWorkshopOrders(
    customerId ? { page: 1, pageSize: 50, filters: [{ field: 'customer_id', value: customerId }] } : undefined,
    { enabled: Boolean(customerId) },
  )
  const orders = customerId
    ? (data?.data ?? []).filter((order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED')
    : []
  return { orders, loading: isLoading }
}
