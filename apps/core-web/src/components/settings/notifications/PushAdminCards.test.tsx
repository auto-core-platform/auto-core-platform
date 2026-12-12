import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../../locales/de/settings.json'
import { PushRoleDefaultsCard } from './PushRoleDefaultsCard'
import { PushTeamCard } from './PushTeamCard'

const mocks = vi.hoisted(() => ({
  defaults: [] as Array<{ role: string; enabledEvents: string[] }>,
  team: [] as Array<Record<string, unknown>>,
  defaultsError: false,
  teamError: false,
  save: vi.fn(),
}))

vi.mock('@/api/push', () => ({
  PUSH_USER_EVENT_TYPES: ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_PART_REQUESTED'],
  usePushRoleDefaults: () => ({ data: mocks.defaultsError ? undefined : mocks.defaults, isError: mocks.defaultsError }),
  usePushTeam: () => ({ data: mocks.teamError ? undefined : mocks.team, isError: mocks.teamError }),
  useUpdatePushRoleDefault: () => ({ mutateAsync: mocks.save, isPending: false }),
}))

const t = deSettings.notifications

function renderWith(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

describe('PushRoleDefaultsCard (AUT-2214)', () => {
  beforeEach(() => {
    mocks.defaultsError = false
    mocks.defaults = [
      { role: 'SERVICE_ADVISOR', enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'] },
      { role: 'PARTS_CLERK', enabledEvents: [] },
    ]
    mocks.save.mockReset().mockResolvedValue(undefined)
  })

  it('shows the default per role and saves a toggle for that role only', async () => {
    renderWith(<PushRoleDefaultsCard />)

    expect(screen.getByText(deSettings.notifications.roles.SERVICE_ADVISOR)).toBeInTheDocument()
    const boxes = screen.getAllByRole('checkbox', { name: t.events.WORKSHOP_PART_REQUESTED.label })
    fireEvent.click(boxes[1])

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({ role: 'PARTS_CLERK', enabledEvents: ['WORKSHOP_PART_REQUESTED'] }),
    )
  })

  it('removes an event from the default', async () => {
    renderWith(<PushRoleDefaultsCard />)

    fireEvent.click(screen.getAllByRole('checkbox', { name: t.events.CUSTOMER_ESTIMATE_DECIDED.label })[0])

    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ role: 'SERVICE_ADVISOR', enabledEvents: [] }))
  })

  it('shows an error when the defaults cannot be loaded', () => {
    mocks.defaultsError = true
    renderWith(<PushRoleDefaultsCard />)

    expect(screen.getByRole('alert')).toHaveTextContent(t.defaults.loadFailed)
  })
})

describe('PushTeamCard (AUT-2214)', () => {
  beforeEach(() => {
    mocks.teamError = false
    mocks.team = [
      { employeeId: 'e1', name: 'Anna', role: 'SERVICE_ADVISOR', deviceRegistered: true, activeEvents: ['CUSTOMER_ESTIMATE_DECIDED'], source: 'ROLE_DEFAULT' },
      { employeeId: 'e2', name: 'Bert', role: 'PARTS_CLERK', deviceRegistered: false, activeEvents: [], source: 'PERSONAL' },
    ]
  })

  it('shows device status, active events and where they come from per person', () => {
    renderWith(<PushTeamCard />)

    expect(screen.getByText('Anna')).toBeInTheDocument()
    expect(screen.getByText(t.team.deviceYes)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label))).toHaveTextContent(t.team.roleDefault)
    expect(screen.getByText(t.team.deviceNo)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(t.team.noEvents))).toHaveTextContent(t.team.personal)
  })

  it('shows the empty and the error state', () => {
    mocks.team = []
    const { unmount } = renderWith(<PushTeamCard />)
    expect(screen.getByText(t.team.empty)).toBeInTheDocument()
    unmount()

    mocks.teamError = true
    renderWith(<PushTeamCard />)
    expect(screen.getByRole('alert')).toHaveTextContent(t.team.loadFailed)
  })
})
