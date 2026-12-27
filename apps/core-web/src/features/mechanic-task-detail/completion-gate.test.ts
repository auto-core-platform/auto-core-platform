import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendDefectLines, focusChecklistItem, hasInspectionChecklist, summarizeChecklist } from './completion-gate'

describe('completion gate (AUT-3190)', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it.each([
    ['a task with a checklist', true, true],
    ['a task without a checklist', false, false],
    ['a task when the flag is missing', undefined, false],
  ])('decides by the server flag, never by the title (AUT-3204): %s', (_case, hasPickerlChecklist, expected) => {
    expect(hasInspectionChecklist({ hasPickerlChecklist })).toBe(expected)
  })

  it('counts open points and finds the first defect without a note', () => {
    const summary = summarizeChecklist([
      { id: 'a', label_snapshot: 'A', passed: false, notes: 'ok' },
      { id: 'b', label_snapshot: 'B', passed: false, notes: ' ' },
      { id: 'c', label_snapshot: 'C', passed: null, notes: null },
    ])
    expect(summary).toMatchObject({ total: 3, openCount: 1, firstOpenId: 'c', firstDefectWithoutNoteId: 'b' })
    expect(summary.defects).toHaveLength(2)
  })

  it('adds only the defect lines the notes do not contain', () => {
    expect(appendDefectLines('Text\nMangel: A', ['Mangel: A', 'Mangel: B'])).toBe('Text\nMangel: A\nMangel: B')
    expect(appendDefectLines('', ['Mangel: A'])).toBe('Mangel: A')
  })

  it('focuses the verdict button or the note field of a row', () => {
    document.body.innerHTML = '<ul><li data-inspection-item="a"><button>OK</button><input></li></ul>'
    const row = document.querySelector('li')!
    Element.prototype.scrollIntoView = vi.fn<() => void>()

    focusChecklistItem('a', 'verdict')
    expect(document.activeElement).toBe(row.querySelector('button'))
    focusChecklistItem('a', 'note')
    expect(document.activeElement).toBe(row.querySelector('input'))
  })
})
