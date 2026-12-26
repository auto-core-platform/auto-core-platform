import * as React from 'react'
import { getApiErrorBody } from '@/api/api-error'
import { getErrorCode } from '@/lib/error-utils'

/**
 * AUT-4622: the two questions the server can ask while an appointment is booked or moved: the quarter hour is full,
 * or the hand-typed bring time needs a decision. The request is repeated with the adviser's answer.
 */
export type BringQuestion =
  | { kind: 'full'; bringAt: string; nextBringAt: string | null }
  | { kind: 'decision'; bringAt: string; defaultBringAt: string; canKeep: boolean }

export type BringAnswer = { allowBringOverLimit?: boolean; bringAt?: string | null; keepBringAt?: boolean }

type OpenQuestion = { question: BringQuestion; resolve: (answer: BringAnswer | null) => void }

let open: OpenQuestion | null = null
/** The one mounted dialog. */
let dialog: (() => void) | null = null

function show(next: OpenQuestion | null) {
  open = next
  dialog?.()
}

function mount(listener: () => void) {
  dialog = listener
  return () => {
    if (dialog === listener) dialog = null
  }
}

export function useOpenBringQuestion(): BringQuestion | null {
  return React.useSyncExternalStore(mount, () => open?.question ?? null)
}

export function answerBringQuestion(answer: BringAnswer | null) {
  const current = open
  if (!current) return
  show(null)
  current.resolve(answer)
}

/** Without a mounted dialog nobody can answer, so the refusal stands. */
function ask(question: BringQuestion): Promise<BringAnswer | null> {
  if (!dialog) return Promise.resolve(null)
  answerBringQuestion(null)
  return new Promise((resolve) => show({ question, resolve }))
}

export function bringQuestionOf(error: unknown): BringQuestion | null {
  const code = getErrorCode(error)
  if (code !== 'WORKSHOP_BRING_SLOT_FULL' && code !== 'WORKSHOP_BRING_DECISION_REQUIRED') return null
  const body = getApiErrorBody(error) as Record<string, unknown> | undefined
  const text = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string) : null)
  const bringAt = text('bringAt')
  if (!bringAt) return null
  if (code === 'WORKSHOP_BRING_SLOT_FULL') return { kind: 'full', bringAt, nextBringAt: text('nextBringAt') }
  return { kind: 'decision', bringAt, defaultBringAt: text('defaultBringAt') ?? bringAt, canKeep: text('canKeep') !== 'false' }
}

/** At most one question of each kind, plus one more full quarter hour after a changed time. */
const MAX_QUESTIONS = 3

/** Sends a booking or move, asking the adviser whatever the server wants to know; cancelling keeps the refusal. */
export async function withBringQuestions<T>(send: (answer: BringAnswer) => Promise<T>): Promise<T> {
  let answers: BringAnswer = {}
  for (let asked = 0; asked < MAX_QUESTIONS; asked += 1) {
    try {
      return await send(answers)
    } catch (error) {
      const question = bringQuestionOf(error)
      const answer = question ? await ask(question) : null
      if (!answer) throw error
      answers = { ...answers, ...answer }
    }
  }
  return send(answers)
}
