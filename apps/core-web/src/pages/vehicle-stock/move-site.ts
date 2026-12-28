type TargetSite = { lots: ReadonlyArray<unknown> }

/** Why the move button is disabled, as a `vehicleStock` key; null while it is enabled. */
export function moveDisabledReasonKey(site: TargetSite | undefined, lotId: string) {
  if (site && site.lots.length === 0) return 'moveSite.noLots' as const
  if (!site || !lotId) return 'moveSite.pickBoth' as const
  return null
}

/** The API refused because an open sale draft has to move with the car; sending it again needs a yes. */
export function needsDraftConfirmation(error: unknown): boolean {
  const data = (error as { data?: { code?: unknown } } | null)?.data
  return data?.code === 'VEHICLE_MOVE_OPEN_SALE_DRAFT'
}
