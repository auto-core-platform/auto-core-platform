import { describe, expect, it } from 'vitest'
import { plannerNavKeyAction } from './planner-nav-keys'

describe('plannerNavKeyAction', () => {
  it('maps t to today and arrows to the view step (1 day, 7 days)', () => {
    expect(plannerNavKeyAction('t', 7, document.body)).toBe('today')
    expect(plannerNavKeyAction('arrowleft', 7, document.body)).toBe(-7)
    expect(plannerNavKeyAction('arrowright', 1, document.body)).toBe(1)
    expect(plannerNavKeyAction('arrowleft', 1, document.body)).toBe(-1)
  })

  it('leaves arrows to a focused element and ignores other keys', () => {
    expect(plannerNavKeyAction('arrowright', 7, document.createElement('div'))).toBeNull()
    expect(plannerNavKeyAction('x', 1, document.body)).toBeNull()
  })
})
