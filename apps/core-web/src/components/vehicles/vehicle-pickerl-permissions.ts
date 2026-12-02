export function canRecordVehicleInspection(
  activeRole: string | null | undefined,
): boolean {
  return (
    activeRole === 'OWNER' ||
    activeRole === 'ADMIN' ||
    activeRole === 'SALES'
  )
}
