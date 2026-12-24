import { describe, expect, it } from 'vitest'
import {
  addChecklistAnswers,
  dropSentAnswers,
  reconcileChecklistAnswers,
  toChecklistItems,
  withChecklistAnswers,
} from './check-in-checklist'

const items = [
  { id: 'a', passed: null, notes: null },
  { id: 'b', passed: null, notes: null },
  { id: 'c', passed: null, notes: null },
]
const answers = addChecklistAnswers({}, [{ id: 'a', passed: true }, { id: 'b', passed: false }, { id: 'c', passed: true }], items)

describe('check-in checklist answers', () => {
  it('shows queued answers over the server items and sends them without the bookkeeping', () => {
    expect(withChecklistAnswers(items, answers).map((item) => item.passed)).toEqual([true, false, true])
    expect(toChecklistItems(answers)[0]).toEqual({ id: 'a', passed: true })
  })

  it('keeps an item that was answered again while the first answer was on its way', () => {
    const again = addChecklistAnswers(answers, [{ id: 'a', passed: false }], items)

    expect(Object.keys(dropSentAnswers(again, answers))).toEqual(['a'])
  })

  it('sorts answers after a conflict into applied, open and changed by someone else', () => {
    const server = [
      { id: 'a', passed: true, notes: null },
      { id: 'b', passed: null, notes: null },
      { id: 'c', passed: false, notes: null },
    ]

    const sorted = reconcileChecklistAnswers(answers, server)

    expect([sorted.applied, sorted.open, sorted.overruled].map(Object.keys)).toEqual([['a'], ['b'], ['c']])
  })

  it('does not report an earlier answer of ours without a reply as someone else’s', () => {
    const answered = addChecklistAnswers({}, [{ id: 'a', passed: true }], [{ id: 'a', passed: null, notes: null }])
    const again = addChecklistAnswers(answered, [{ id: 'a', passed: false }], [])

    const sorted = reconcileChecklistAnswers(again, [{ id: 'a', passed: true, notes: null }], [answered])

    expect(Object.keys(sorted.open)).toEqual(['a'])
  })
})
