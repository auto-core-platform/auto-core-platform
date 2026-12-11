/** Planner paging shortcuts: `T` = today, arrows = previous / next period. Ignored while typing or with modifiers. */
export type PlannerNavKeyAction = 'today' | number | null

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target' | 'defaultPrevented'>

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.closest('input, textarea, select, [role="dialog"], [role="listbox"], [role="menu"]') !== null
}

export function plannerNavKeyAction(event: KeyLike, step: number): PlannerNavKeyAction {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return null
  if (isTypingTarget(event.target)) return null
  if (event.key === 't' || event.key === 'T') return 'today'
  if (event.key === 'ArrowLeft') return -step
  if (event.key === 'ArrowRight') return step
  return null
}
