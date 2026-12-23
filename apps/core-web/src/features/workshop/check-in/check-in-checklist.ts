import type { CheckInChecklistAnswer, CheckInChecklistAnswers } from './check-in-offline-store'

type Item = { id: string; passed: boolean | null; notes: string | null }
type AnsweredItem = { id: string; passed?: boolean; notes?: string }

/** The server items as the advisor sees them: with the answers it does not have yet. */
export function withChecklistAnswers<T extends Item>(items: T[], answers: CheckInChecklistAnswers): T[] {
  return items.map((item) => {
    const answer = answers[item.id]
    if (!answer) return item
    return { ...item, passed: answer.passed ?? item.passed, notes: answer.notes ?? item.notes }
  })
}

export function addChecklistAnswers(
  answers: CheckInChecklistAnswers,
  answered: AnsweredItem[],
  serverItems: Item[],
): CheckInChecklistAnswers {
  const next = { ...answers }
  for (const { id, ...values } of answered) {
    const server = serverItems.find((item) => item.id === id)
    const seen = next[id]?.seen ?? { passed: server?.passed ?? null, notes: server?.notes ?? null }
    next[id] = { ...next[id], ...values, seen }
  }
  return next
}

/** Removes the answers that were sent; an item answered again meanwhile stays. */
export function dropSentAnswers(answers: CheckInChecklistAnswers, sent: CheckInChecklistAnswers): CheckInChecklistAnswers {
  return Object.fromEntries(Object.entries(answers).filter(([id, answer]) => sent[id] !== answer))
}

export function toChecklistItems(answers: CheckInChecklistAnswers): AnsweredItem[] {
  return Object.entries(answers).map(([id, { seen: _seen, ...values }]) => ({ id, ...values }))
}

function holds(values: { passed: boolean | null; notes: string | null }, answer: CheckInChecklistAnswer): boolean {
  const passed = answer.passed === undefined || values.passed === answer.passed
  return passed && (answer.notes === undefined || (values.notes ?? '') === answer.notes)
}

function isOwnState(server: Item, id: string, answer: CheckInChecklistAnswer, unanswered: CheckInChecklistAnswers[]) {
  if (server.passed === answer.seen.passed && server.notes === answer.seen.notes) return true
  return unanswered.some((sent) => sent[id] !== undefined && holds(server, sent[id]))
}

/**
 * Sorts answers after a conflict: `applied` are on the server already (our unanswered save), `open` are on items
 * nobody else touched (also when they hold an earlier answer of ours that got no reply), `overruled` were changed
 * by someone else.
 */
export function reconcileChecklistAnswers(
  answers: CheckInChecklistAnswers,
  serverItems: Item[],
  unanswered: CheckInChecklistAnswers[] = [],
) {
  const applied: CheckInChecklistAnswers = {}
  const open: CheckInChecklistAnswers = {}
  const overruled: CheckInChecklistAnswers = {}
  for (const [id, answer] of Object.entries(answers)) {
    const server = serverItems.find((item) => item.id === id)
    if (server && holds(server, answer)) applied[id] = answer
    else if (server && isOwnState(server, id, answer, unanswered)) open[id] = answer
    else overruled[id] = answer
  }
  return { applied, open, overruled }
}
