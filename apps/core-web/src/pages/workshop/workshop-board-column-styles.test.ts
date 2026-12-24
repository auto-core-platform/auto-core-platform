import { describe, expect, it } from 'vitest'
import { workshopBoardCountBadgeClassName, workshopBoardScrollerClassName } from './workshop-board-column-styles'

describe('workshopBoardCountBadgeClassName', () => {
  it('highlights the badge only when asked to', () => {
    expect(workshopBoardCountBadgeClassName(true)).toContain('bg-primary')
    expect(workshopBoardCountBadgeClassName(false)).not.toContain('bg-primary')
    expect(workshopBoardCountBadgeClassName(false)).toContain('bg-border')
  })
})

describe('workshopBoardScrollerClassName', () => {
  it('turns scroll snap and smooth scrolling off while a card is dragged', () => {
    expect(workshopBoardScrollerClassName(true)).toContain('snap-none')
    expect(workshopBoardScrollerClassName(true)).toContain('scroll-auto')
  })

  it('leaves the scroller unchanged without a drag', () => {
    expect(workshopBoardScrollerClassName(false)).toBeUndefined()
  })
})
