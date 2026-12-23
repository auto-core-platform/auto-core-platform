/**
 * Models whose rows decide the available workshop hours (AUT-3829): absences, employees and their schedules, the
 * site calendar (holidays, opening hours, settings) and the bays.
 */
const CAPACITY_SOURCE_MODELS: ReadonlySet<string> = new Set([
  'Bay',
  'Employee',
  'EmployeeWorkSchedule',
  'LeaveRequest',
  'Site',
  'WorkshopHoliday',
  'WorkshopOpeningHour',
]);

/** False for other models and for a batch write that matched no row. */
export function changesWorkshopCapacity(
  model: string,
  result: unknown,
): boolean {
  return (
    CAPACITY_SOURCE_MODELS.has(model) &&
    (result as { count?: unknown } | null | undefined)?.count !== 0
  );
}
