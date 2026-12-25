import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PartsDemandNavBadge } from './PartsDemandNavBadge'

const mocks = vi.hoisted(() => ({
  shortages: undefined as unknown[] | undefined,
  activeSiteId: 'site-1' as string | null,
  usePartsShortages: vi.fn(),
  counterDemand: undefined as unknown[] | undefined,
}))
vi.mock('@/api/counter-parts', () => ({ useCounterDemand: () => ({ data: mocks.counterDemand }) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: mocks.activeSiteId } }) }))
vi.mock('@/api/parts-requisitions', () => ({
  usePartsShortages: (enabled: boolean, refetchInterval: number) => {
    mocks.usePartsShortages(enabled, refetchInterval)
    return { data: mocks.shortages }
  },
}))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  mocks.activeSiteId = 'site-1'
  mocks.counterDemand = undefined
  mocks.usePartsShortages.mockClear()
})

describe('PartsDemandNavBadge', () => {
  it.each([
    [1, '1 offene Teilezeile'],
    [3, '3 offene Teilezeilen'],
  ])('WHEN %i lines are open THEN the badge shows the number', (count, label) => {
    mocks.shortages = Array.from({ length: count }, () => ({}))
    render(<PartsDemandNavBadge />)
    expect(screen.getByLabelText(label).textContent).toBe(String(count))
    expect(mocks.usePartsShortages).toHaveBeenCalledWith(true, 60_000)
  })

  it('WHEN a customer line waits next to workshop lines THEN it is counted too', () => {
    mocks.shortages = [{}]
    mocks.counterDemand = [{}]
    render(<PartsDemandNavBadge />)
    expect(screen.getByLabelText('2 offene Teilezeilen').textContent).toBe('2')
  })

  it.each([[[]], [undefined]])('WHEN the list is empty or not loaded (%j) THEN nothing is rendered', (shortages) => {
    mocks.shortages = shortages
    expect(render(<PartsDemandNavBadge />).container.textContent).toBe('')
  })

  it('WHEN the session has no active site THEN the list is not requested', () => {
    mocks.activeSiteId = null
    mocks.shortages = undefined
    render(<PartsDemandNavBadge />)
    expect(mocks.usePartsShortages).toHaveBeenCalledWith(false, 60_000)
  })
})
