import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopHolidays } from '@/api/workshop'

/** Workshop holidays of a month for the leave grid; empty when the role may not read holidays. */
export function useMonthHolidays(range: { from: string; to: string }) {
  const access = useAccess()
  const query = useWorkshopHolidays(range.from, range.to, { enabled: can(access, 'workshop.holiday.read') })
  return query.data?.data
}
