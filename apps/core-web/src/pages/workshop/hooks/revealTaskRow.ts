/**
 * AUT-2029: after a task was expanded from the Abrechnung, scrolls its row into view and focuses it once the
 * page has re-rendered (the Abrechnung closes first), so the task is on screen also at phone width.
 */
export function revealTaskRow(taskId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-workshop-task-id="${CSS.escape(taskId)}"]`)
      row?.scrollIntoView({ block: 'start' })
      row?.focus({ preventScroll: true })
    }),
  )
}
