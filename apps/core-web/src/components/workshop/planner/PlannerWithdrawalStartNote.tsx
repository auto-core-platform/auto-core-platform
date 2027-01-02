import { useWorkshopFreeSlots } from '@/api/workshop-free-slots'
import { WithdrawalStartNote } from '@/components/workshop/WithdrawalStartNote'

/** Only the start date is read from the answer, so the shortest search with one proposal is enough. */
const probe = (orderId: string) => ({ durationMinutes: 30, limit: 1, orderId })

/** AUT-4239: says when an existing order is held by its withdrawal period. Nothing without an order or on failure. */
export function PlannerWithdrawalStartNote({ orderId }: { orderId: string | undefined }) {
  const { data } = useWorkshopFreeSlots(orderId ? probe(orderId) : null)
  return <WithdrawalStartNote date={data?.earliestStartDate} />
}
