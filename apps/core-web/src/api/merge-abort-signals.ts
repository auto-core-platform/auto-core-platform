export type MergedAbortSignal = {
  signal: AbortSignal | undefined
  /** Call it when the request failed: removes the listeners from the source signals. */
  release: () => void
  /** Call it with the answer: removes the listeners once the body is read, so an abort still stops the download. */
  releaseAfterBody: (response: Response) => void
}

const noop = () => {}

function withoutListeners(signal: AbortSignal | undefined): MergedAbortSignal {
  return { signal, release: noop, releaseAfterBody: noop }
}

/**
 * Returns a signal that aborts with the first of `signals` and keeps its reason.
 * iOS Safari below 17.4 has no `AbortSignal.any`; there the signals are joined with listeners. The first abort also
 * removes them, so a body that nobody reads holds them only until the request timeout fires.
 */
export function mergeAbortSignals(signals: AbortSignal[]): MergedAbortSignal {
  if (signals.length < 2) return withoutListeners(signals[0])
  if (typeof AbortSignal.any === 'function') return withoutListeners(AbortSignal.any(signals))

  const controller = new AbortController()
  const aborted = signals.find((signal) => signal.aborted)
  if (aborted) {
    controller.abort(aborted.reason)
    return withoutListeners(controller.signal)
  }

  const release = () => signals.forEach((signal) => signal.removeEventListener('abort', onAbort))
  function onAbort(event: Event) {
    release()
    controller.abort((event.target as AbortSignal).reason)
  }
  signals.forEach((signal) => signal.addEventListener('abort', onAbort))

  const releaseAfterBody = (response: Response) => {
    if (!response.body) {
      release()
      return
    }
    for (const method of ['arrayBuffer', 'blob', 'formData', 'json', 'text'] as const) {
      const read = response[method].bind(response) as () => Promise<unknown>
      Object.defineProperty(response, method, { configurable: true, value: () => read().finally(release) })
    }
  }

  return { signal: controller.signal, release, releaseAfterBody }
}
