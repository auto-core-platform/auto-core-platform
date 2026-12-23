import type { QueryClient } from '@tanstack/react-query'

export const CHECK_IN_INSPECTION_SAVE_KEY = ['workshop-check-in-inspection-save'] as const

/**
 * Resolves once no checklist save is running. A save paused while offline is not waited for,
 * because it would hold the screen until the connection returns.
 */
export function waitForInspectionSave(queryClient: QueryClient): Promise<void> {
  const running = () =>
    queryClient.isMutating({
      mutationKey: CHECK_IN_INSPECTION_SAVE_KEY,
      predicate: (mutation) => !mutation.state.isPaused,
    }) > 0
  if (!running()) return Promise.resolve()
  return new Promise((resolve) => {
    const unsubscribe = queryClient.getMutationCache().subscribe(() => {
      if (running()) return
      unsubscribe()
      resolve()
    })
  })
}
