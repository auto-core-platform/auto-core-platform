import { useCallback, useState } from 'react'

import type { LeaveEmployee } from '@/components/hr/LeaveBookingSheet'

import { withOwnAverage } from './leave-employees'

type HrMe = Parameters<typeof withOwnAverage>[0]

type CreateSelection = { employeeId?: string; startOn?: string; endOn?: string }

/**
 * Open state and preselection of the leave sheet. `begin` opens it for the given employee and dates, defaulting to the
 * own employee, else the first one.
 */
export function useLeaveCreateSheet(me: HrMe | undefined, employees: readonly LeaveEmployee[]) {
  const ownEmployeeId = me?.employee.id
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<CreateSelection>({})
  const defaultEmployeeId = ownEmployeeId ?? employees[0]?.id
  const begin = useCallback(
    (employeeId?: string, startOn?: string, endOn?: string) => {
      setSelection({ employeeId: employeeId ?? defaultEmployeeId, startOn, endOn })
      setOpen(true)
    },
    [defaultEmployeeId],
  )
  const selectedEmployee =
    employees.find((employee) => employee.id === selection.employeeId) ?? withOwnAverage(me) ?? employees[0]
  const close = useCallback(() => setOpen(false), [])
  return { open, setOpen, close, selection, begin, selectedEmployee }
}
