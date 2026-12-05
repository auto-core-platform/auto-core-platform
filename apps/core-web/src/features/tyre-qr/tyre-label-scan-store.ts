import { useSyncExternalStore } from 'react'

import { classifyTyreLabelInput } from './tyre-label'

export type TyreLabelScanRequest = {
  open: boolean
  /** Text to resolve at once (pasted label URL, id or code); `null` starts the camera. */
  code: string | null
}

const CLOSED: TyreLabelScanRequest = { open: false, code: null }
let request: TyreLabelScanRequest = CLOSED
const listeners = new Set<() => void>()

function set(next: TyreLabelScanRequest) {
  request = next
  for (const listener of listeners) listener()
}

export function openTyreLabelScanner(code: string | null = null) {
  set({ open: true, code })
}

/** Pasted or wedge-typed label text: opens the set (via resolve) and reports whether the text was a label. */
export function openTyreLabelFromText(text: string, enabled: boolean): boolean {
  if (!enabled || !classifyTyreLabelInput(text)) return false
  openTyreLabelScanner(text.trim())
  return true
}

export function closeTyreLabelScanner() {
  set(CLOSED)
}

export function useTyreLabelScanRequest(): TyreLabelScanRequest {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => request,
    () => CLOSED,
  )
}
