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

/** The first open scan of a task that was just opened; its text may stand in the entry field instead of the list. */
export function revealOpenScan(taskId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const editor = document.querySelector(`[data-workshop-task-editor="${CSS.escape(taskId)}"]`)
      const scan = editor?.querySelector<HTMLElement>('[data-open-scan]') ?? editor?.querySelector<HTMLElement>('[data-line-entry]')
      scan?.scrollIntoView({ block: 'center' })
      scan?.focus({ preventScroll: true })
    }),
  )
}

/** AUT-4400: the same for one line of an expanded task, opened from the extra-work dialog. */
export function revealLineRow(lineId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-line-item-id="${CSS.escape(lineId)}"]`)
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
    }),
  )
}
