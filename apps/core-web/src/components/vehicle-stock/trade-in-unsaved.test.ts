import { describe, expect, it } from 'vitest'
import { tradeInUnsaved } from './trade-in-unsaved'

const open = { input: 'a', lastSaved: null, formChanged: true, canEdit: true, editable: true, busy: false, lastFailed: null }

describe('tradeInUnsaved', () => {
  it.each([
    ['an open edit', open, { pending: true, failed: false, unsavable: false }],
    ['a refused save', { ...open, lastFailed: 'a' }, { pending: false, failed: true, unsavable: false }],
    ['an incomplete edit', { ...open, input: null }, { pending: false, failed: false, unsavable: true }],
    ['a stored form', { ...open, lastSaved: 'a' }, { pending: false, failed: false, unsavable: false }],
    ['a locked form', { ...open, canEdit: false, editable: false }, { pending: false, failed: false, unsavable: false }],
    ['a running save', { ...open, lastSaved: 'a', busy: true }, { pending: true, failed: false, unsavable: false }],
  ])('reports %s', (_name, state, expected) => {
    expect(tradeInUnsaved(state)).toEqual(expected)
  })
})
