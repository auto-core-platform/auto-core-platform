import { useSyncExternalStore } from 'react'
import type { BoardHandoverRequest } from '@/pages/workshop/BoardHandoverDialog'
import type { BoardHandoverMode } from '@/pages/workshop/workshop-board-handover'

interface OpenPrompt {
  request: BoardHandoverRequest
  resolve: (mode: BoardHandoverMode | null) => void
}

let current: OpenPrompt | null = null
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

/** Opens the handover dialog outside the board (details, Cmd+K, peek). Resolves with the choice, or null on cancel. */
export function askBoardHandover(request: BoardHandoverRequest): Promise<BoardHandoverMode | null> {
  current?.resolve(null)
  return new Promise((resolve) => {
    current = { request, resolve }
    emit()
  })
}

export function answerBoardHandover(mode: BoardHandoverMode | null) {
  const open = current
  current = null
  emit()
  open?.resolve(mode)
}

export function useBoardHandoverPrompt(): BoardHandoverRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current?.request ?? null,
  )
}
