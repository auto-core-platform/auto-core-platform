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

const LINE_POLL_MS = 50
const LINE_GIVE_UP_MS = 5_000

/**
 * AUT-4400: the same for one line of an expanded task, opened from the extra-work dialog. AUT-4774: with
 * `priceField` the cursor goes into the line's price field; a read-only line takes the focus itself. The editor of
 * a task that was closed can take longer than two frames, so this waits for the row.
 */
export function revealLineRow(lineId: string, priceField = false): void {
  const startedAt = Date.now()
  const reveal = () => {
    const row = document.querySelector<HTMLElement>(`[data-line-item-id="${CSS.escape(lineId)}"]`)
    if (!row) {
      if (Date.now() - startedAt < LINE_GIVE_UP_MS) window.setTimeout(reveal, LINE_POLL_MS)
      return
    }
    const price = priceField ? row.querySelector<HTMLInputElement>('[data-line-price] input') : null
    const target = price ?? row
    target.scrollIntoView({ block: 'center' })
    target.focus({ preventScroll: true })
    price?.select()
  }
  requestAnimationFrame(() => requestAnimationFrame(reveal))
}
