import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CapacityDayStaffing } from './CapacityDayStaffing'

registerGermanUiForTests()

const session = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(session.role),
}))

const day = {
  isClosed: false,
  mechanicCount: 3,
  presentMechanicCount: 3,
  availableHours: 21.25,
  absentMechanicNames: ['Lukas Hofer'],
  absentMechanics: [{ name: 'Lukas Hofer', dayPart: 'MORNING' }],
} as WorkshopCapacityWeek['days'][number]

describe('CapacityDayStaffing', () => {
  afterEach(cleanup)

  it('names the half day of an absent mechanic in the day view (AUT-3083)', async () => {
    render(<CapacityDayStaffing day={day} showAbsent />)
    expect(await screen.findByText(/Lukas Hofer \(Vormittag\)/)).toBeVisible()
  })

  const open = { ...day, pendingLeave: { count: 1, hours: 8.5 } }
  const renderOpen = (shown: WorkshopCapacityWeek['days'][number]) =>
    render(
      <MemoryRouter>
        <CapacityDayStaffing day={shown} />
      </MemoryRouter>,
    )

  it('AUT-3835: links the open request for a role that decides leave, hours unchanged', async () => {
    session.role = 'ADMIN'
    renderOpen(open)
    const link = await screen.findByRole('link', { name: /1 Antrag offen \(−8,5\sh\)/ })
    expect(link).toHaveAttribute('href', '/hr/leave')
    expect(screen.getByTestId('capacity-day-staffing')).toHaveTextContent(/21,25\sh verfügbar/)
  })

  it.each(['SALES', 'DEMO'] as const)('AUT-3835: %s sees the note without link, name or reason', async (role) => {
    session.role = role
    renderOpen(open)
    const note = await screen.findByTestId('capacity-day-pending-leave')
    expect(note).toHaveTextContent(/^1 Antrag offen \(−8,5\sh\)$/)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('AUT-3835: uses the plural and drops the hours when approval changes none', async () => {
    session.role = 'ADMIN'
    renderOpen({ ...day, pendingLeave: { count: 2, hours: 0 } })
    expect(await screen.findByRole('link', { name: '2 Anträge offen' })).toBeInTheDocument()
  })

  it.each([
    ['without an open request', { ...day, pendingLeave: null }],
    ['on a closed day', { ...open, isClosed: true }],
  ])('AUT-3835: shows no note %s', (_name, shown) => {
    renderOpen(shown)
    expect(screen.queryByTestId('capacity-day-pending-leave')).not.toBeInTheDocument()
  })
})
