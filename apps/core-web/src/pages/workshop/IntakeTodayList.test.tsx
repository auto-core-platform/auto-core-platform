import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { IntakeTodayList } from './IntakeTodayList'

const mocks = vi.hoisted(() => ({
  role: 'SALES' as string,
  planner: { data: undefined as unknown, isLoading: false, isError: false },
  range: [] as string[],
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }),
  useWorkshopPlanner: (from: string, to: string) => {
    mocks.range = [from, to]
    return mocks.planner
  },
}))
function setPlanner(bookings: unknown[]) {
  mocks.planner = { data: { timezone: 'Europe/Vienna', bookings }, isLoading: false, isError: false }
}

function renderList() {
  return render(
    <MemoryRouter>
      <IntakeTodayList search="" />
    </MemoryRouter>,
  )
}

describe('IntakeTodayList (AUT-1956)', () => {
  beforeEach(() => {
    mocks.role = 'SALES'
    setPlanner([])
  })

  it('renders nothing without planner access', () => {
    mocks.role = 'ACCOUNTING'
    const { container } = renderList()
    expect(container).toBeEmptyDOMElement()
  })

  it('queries exactly today in the site zone', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T23:30:00Z')) // already 11 Dec in Vienna
    renderList()
    vi.useRealTimers()
    expect(mocks.range).toEqual(['2026-12-10T23:00:00.000Z', '2026-12-11T23:00:00.000Z'])
  })
})
