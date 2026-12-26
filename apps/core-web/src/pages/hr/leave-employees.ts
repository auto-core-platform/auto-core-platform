import type { Employee } from '@/api/employees'
import type { LeaveEmployee } from '@/components/hr/LeaveBookingSheet'

type ListedEmployee = Pick<Employee, 'id' | 'name' | 'role' | 'leaveBalanceYear'> & {
  /** Null for a colleague whose leave the viewer may not see (AUT-3057). */
  averageWorkdayMinutes: number | null
  remainingLeaveMinutes: number | null
}

type HrMe = { employee: Pick<Employee, 'id' | 'name' | 'role'>; averageWorkdayMinutes: number }

/** Own workday length in minutes; 0 (unknown, shows minutes) until /hr/me is loaded. */
export function ownAverageWorkday(me: HrMe | undefined): number {
  return me?.averageWorkdayMinutes ?? 0
}

/**
 * Employees for the booking sheet with their workday length (turns minutes into days). Own days come from /hr/me,
 * which every role with an employee record may read; the others from the employee list.
 */
export function toLeaveEmployees(listed: ListedEmployee[], me: HrMe | undefined): LeaveEmployee[] {
  return listed.map(({ id, name, role, averageWorkdayMinutes, remainingLeaveMinutes, leaveBalanceYear }) => ({
    id,
    name,
    role,
    remainingLeave: remainingLeaveMinutes === null ? undefined : { minutes: remainingLeaveMinutes, year: leaveBalanceYear },
    averageWorkdayMinutes: id === me?.employee.id ? ownAverageWorkday(me) : (averageWorkdayMinutes ?? 0),
  }))
}

export function withOwnAverage(me: HrMe | undefined): LeaveEmployee | undefined {
  return me ? { ...me.employee, averageWorkdayMinutes: me.averageWorkdayMinutes } : undefined
}
