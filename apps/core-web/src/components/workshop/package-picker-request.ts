const EVENT = 'acp:open-package-picker'
let pendingTaskId: string | null = null

/** Asks the picker of one task to open (Cmd+K "add package"); a picker mounted later still sees it. */
export function requestPackagePicker(taskId: string): void {
  pendingTaskId = taskId
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: taskId }))
}

/** True once for the task whose open request has not been handled yet. */
export function consumePendingPackagePicker(taskId: string): boolean {
  if (pendingTaskId !== taskId) return false
  pendingTaskId = null
  return true
}

/** Subscribes to open requests; returns the unsubscribe function. */
export function onPackagePickerRequest(listener: (taskId: string) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<string>).detail)
  window.addEventListener(EVENT, handler)
  return () => window.removeEventListener(EVENT, handler)
}
