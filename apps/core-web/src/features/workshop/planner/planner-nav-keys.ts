/** Planner paging keys of the shared shortcut dispatcher (receives lowercased keys): T = today, arrows page. */
export type PlannerNavKeyAction = 'today' | number | null

/**
 * Arrow keys only page while nothing has focus: on a focused element (e.g. the sideways-scrolling week grid)
 * they keep their native meaning.
 */
export function plannerNavKeyAction(key: string, step: number, target: EventTarget | null): PlannerNavKeyAction {
  if (key === 't') return 'today'
  if (target !== document.body) return null
  if (key === 'arrowleft') return -step
  if (key === 'arrowright') return step
  return null
}
