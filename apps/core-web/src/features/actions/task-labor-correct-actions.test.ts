// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { WorkshopLaborEntry } from '@/api/workshop-labor-entries'
import { createTaskLaborCorrectAction, createTaskLaborCorrectButtonAction } from './task-labor-correct-actions'

const entry = (id: string, endedAt: string | null): WorkshopLaborEntry => ({
  id,
  employeeId: 'e1',
  employeeName: 'Max Mechaniker',
  startedAt: '2026-12-04T07:00:00.000Z',
  endedAt,
  pauseReason: null,
  needsReview: true,
})

describe('task labor correct actions (AUT-3001)', () => {
  it('lists only closed entries as palette children and opens the dialog for the picked one', () => {
    const action = createTaskLaborCorrectAction([entry('a', '2026-12-04T15:00:00.000Z'), entry('b', null)], { action: 'Auftragszeit korrigieren', entry: (e) => e.id })
    const children = action.children as { id: string; run: (record: { id: string }, context: { open: (e: WorkshopLaborEntry) => void }) => void }[]
    expect(children).toHaveLength(1)
    const open = vi.fn()
    children[0].run({ id: 'o1' }, { open })
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
    expect(action.isEnabled({ id: 'o1' })).toBe(true)
  })

  it('is disabled without closed entries and hidden for roles without the permission', () => {
    expect(createTaskLaborCorrectAction([entry('b', null)], { action: 'x', entry: (e) => e.id }).isEnabled({ id: 'o1' })).toBe(false)
    const button = createTaskLaborCorrectButtonAction(entry('a', '2026-12-04T15:00:00.000Z'), 'Korrigieren')
    expect(button.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(button.isAllowed(accessForRole('SALES'))).toBe(false)
    expect(button.isAllowed(accessForRole('TECH'))).toBe(false)
  })

  it('gives each task its own palette id and task-named label on an order with several tasks', () => {
    const labels = { action: 'Auftragszeit korrigieren', entry: (e: WorkshopLaborEntry) => e.id }
    const done = [entry('a', '2026-12-04T15:00:00.000Z')]
    const first = createTaskLaborCorrectAction(done, { ...labels, action: 'Auftragszeit korrigieren · Bremsen' }, 't1')
    const second = createTaskLaborCorrectAction(done, { ...labels, action: 'Auftragszeit korrigieren · Reifen' }, 't2')
    expect(first.id).not.toBe(second.id)
    expect(first.label).toContain('Bremsen')
    expect(second.label).toContain('Reifen')
    const childIds = [first, second].flatMap((a) => (a.children as { id: string }[]).map((c) => c.id))
    expect(new Set(childIds).size).toBe(2)
  })
})
