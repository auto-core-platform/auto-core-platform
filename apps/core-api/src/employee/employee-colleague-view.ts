/** What a caller without `employee.details.read` gets of a colleague (AUT-3057): name, role and status. */
const HIDDEN_COLLEAGUE_FIELDS = {
  userId: null,
  userEmail: null,
  userDisplayName: null,
  loginActive: null,
  homeSiteId: null,
  homeSiteName: null,
  motherLanguageCode: null,
  hiredOn: null,
  leaveServiceFrom: null,
  leaveEntitlementMonths: null,
  leaveRaiseMinutes: null,
  annualLeaveMinutes: null,
  carryoverMinutes: null,
  remainingLeaveMinutes: null,
  entitledLeaveMinutes: null,
  averageWorkdayMinutes: null,
} as const;

/** The caller's own record stays complete; every other record is blanked. */
export function toColleagueView<T extends { id: string }>(
  employees: readonly T[],
  ownEmployeeId: string | null,
) {
  return employees.map((employee) =>
    employee.id === ownEmployeeId
      ? employee
      : { ...employee, ...HIDDEN_COLLEAGUE_FIELDS },
  );
}
