/** A Cmd+K request to open a control of one task; a control mounted later still sees it. */
export function createTaskOpenRequest(eventName: string) {
  let pendingTaskId: string | null = null

  return {
    request(taskId: string): void {
      pendingTaskId = taskId
      window.dispatchEvent(new CustomEvent<string>(eventName, { detail: taskId }))
    },
    /** True once for the task whose open request has not been handled yet. */
    consume(taskId: string): boolean {
      if (pendingTaskId !== taskId) return false
      pendingTaskId = null
      return true
    },
    /** Subscribes to open requests; returns the unsubscribe function. */
    subscribe(listener: (taskId: string) => void): () => void {
      const handler = (event: Event) => listener((event as CustomEvent<string>).detail)
      window.addEventListener(eventName, handler)
      return () => window.removeEventListener(eventName, handler)
    },
  }
}
