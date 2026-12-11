import { describe, expect, it } from 'vitest'
import { plannerNavKeyAction } from './planner-nav-keys'

function key(k: string, extra: Partial<KeyboardEvent> = {}, target: EventTarget | null = document.body) {
  return { key: k, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, target, ...extra }
}

describe('plannerNavKeyAction', () => {
  it('maps T to today and arrows to the step', () => {
    expect(plannerNavKeyAction(key('t'), 7)).toBe('today')
    expect(plannerNavKeyAction(key('T'), 7)).toBe('today')
    expect(plannerNavKeyAction(key('ArrowLeft'), 7)).toBe(-7)
    expect(plannerNavKeyAction(key('ArrowRight'), 1)).toBe(1)
  })

  it('ignores other keys, modifiers and typing targets', () => {
    expect(plannerNavKeyAction(key('x'), 1)).toBeNull()
    expect(plannerNavKeyAction(key('t', { metaKey: true }), 1)).toBeNull()
    expect(plannerNavKeyAction(key('t', { defaultPrevented: true }), 1)).toBeNull()
    expect(plannerNavKeyAction(key('t', {}, document.createElement('input')), 1)).toBeNull()
  })
})
