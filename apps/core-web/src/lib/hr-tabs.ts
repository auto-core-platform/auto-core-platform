import { can, canAny, isMechanicProfile, type Access, type PermissionId } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const HR_TABS = [
  { labelKey: 'layout.tabs.employees', to: 'employees', path: APP_ROUTE_PATHS.hrEmployees, anyOf: ['employee.read'] },
  { labelKey: 'layout.tabs.clock', to: 'clock', path: APP_ROUTE_PATHS.hrClock, anyOf: ['hr.self.clock.read', 'hr.attendance.read'] },
  { labelKey: 'layout.tabs.leave', to: 'leave', path: '/hr/leave', anyOf: ['hr.self.leave.read', 'hr.leave.read'] },
] as const satisfies readonly { labelKey: string; to: string; path: string; anyOf: readonly PermissionId[] }[]

/** The HR tabs the member may open, in display order. */
export function getVisibleHrTabs(access: Access) {
  return HR_TABS.filter((tab) => canAny(access, tab.anyOf))
}

/** Whether "Personal" shows: the employee list, or the own time clock. Mechanics punch in their own shell. */
export function canOpenHr(access: Access): boolean {
  return can(access, 'employee.read') || (can(access, 'hr.self.clock.read') && !isMechanicProfile(access))
}

/** Where "Personal" leads: the employee list, without that right directly the time clock. */
export function getHrLandingPath(access: Access): string {
  return can(access, 'employee.read') ? APP_ROUTE_PATHS.hrEmployees : APP_ROUTE_PATHS.hrClock
}
