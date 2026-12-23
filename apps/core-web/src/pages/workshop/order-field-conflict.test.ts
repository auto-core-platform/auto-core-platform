import { describe, expect, it } from 'vitest'
import { mergeConflictingTexts, readOrderField } from './order-field-conflict'
import type { WorkshopOrder } from '@/api/types'

describe('mergeConflictingTexts (AUT-4018)', () => {
  it.each([
    ['appended text', 'Bremsen', 'Bremsen, nicht fahren!', 'Bremsen\nAuspuff laut', 'Bremsen, nicht fahren!\nAuspuff laut'],
    ['rewritten text', 'Bremsen', 'Bremsen, nicht fahren!', 'Auspuff laut', 'Bremsen, nicht fahren!\nAuspuff laut'],
    ['empty start', '', 'Ölverlust', 'Auspuff laut', 'Ölverlust\nAuspuff laut'],
    ['colleague cleared the field', 'Bremsen', '', 'Bremsen Auspuff', 'Auspuff'],
    ['nothing added', 'Bremsen', 'Bremsen, nicht fahren!', 'Bremsen ', 'Bremsen, nicht fahren!'],
  ])('%s', (_name, base, theirs, mine, merged) => {
    expect(mergeConflictingTexts(base, theirs, mine)).toBe(merged)
  })
})

describe('readOrderField', () => {
  it('reads an empty order as empty texts and no priority', () => {
    const order = { id: 'o1' } as WorkshopOrder
    expect(readOrderField(order, 'notes')).toBe('')
    expect(readOrderField(order, 'reportedIssue')).toBe('')
    expect(readOrderField(order, 'priority')).toBeNull()
  })
})
