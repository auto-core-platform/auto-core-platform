export type CapacityView = 'bay' | 'mechanic'

/** `?day=YYYY-MM-DD` names the day a conflict hint jumped to. */
export const CAPACITY_DAY_PARAM = 'day'

/** Query string of the given view; everything else (week) stays. The bay grid is the default. */
export function capacityViewParams(current: URLSearchParams, view: CapacityView, day?: string): URLSearchParams {
  const params = new URLSearchParams(current)
  if (view === 'mechanic') params.set('view', 'mechanic')
  else params.delete('view')
  if (day) params.set(CAPACITY_DAY_PARAM, day)
  else params.delete(CAPACITY_DAY_PARAM)
  return params
}
