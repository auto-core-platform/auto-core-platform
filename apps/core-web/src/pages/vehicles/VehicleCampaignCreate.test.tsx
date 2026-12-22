import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { deVehicles } from '@/test/de-vehicles'
import { VehicleCampaignCreate } from './VehicleCampaignCreate'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const createMutation = vi.fn()

function setup(role: FixtureRole, url = '/vehicles/v-1') {
  vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole(role))
  render(
    <MemoryRouter initialEntries={[url]}>
      <VehicleCampaignCreate vehicleId='v-1' />
    </MemoryRouter>,
  )
}

const addButton = () => screen.queryByRole('button', { name: deVehicles.campaign.add })
const field = (label: string) => screen.getByLabelText(label)
const saveButton = () => screen.getByRole('button', { name: deVehicles.notices.dialog.save })

describe('VehicleCampaignCreate', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(noticesApi.useCreateVehicleCampaign).mockReturnValue({
      mutateAsync: createMutation,
      isPending: false,
    } as never)
    await ensureNamespaceLoaded('vehicles')
  })
  afterEach(cleanup)

  it.each<FixtureRole>(['OWNER', 'ADMIN', 'SALES'])('offers "Neue Aktion" to %s', (role) => {
    setup(role)
    expect(addButton()).not.toBeNull()
  })

  it.each<FixtureRole>(['TECH', 'ACCOUNTING'])('hides it from %s, also for the Cmd+K link', (role) => {
    setup(role, '/vehicles/v-1?action=vehicle.campaignAdd')
    expect(addButton()).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says why saving is disabled until code and title are entered, then sends the recall', async () => {
    createMutation.mockResolvedValue({})
    setup('SALES', '/vehicles/v-1?action=vehicle.campaignAdd')

    expect(saveButton()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(deVehicles.campaign.missing)
    fireEvent.change(field(deVehicles.campaign.code), { target: { value: ' R-1 ' } })
    fireEvent.change(field(deVehicles.campaign.title), { target: { value: 'Synthetic recall' } })
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(saveButton())

    await waitFor(() =>
      expect(createMutation).toHaveBeenCalledWith({
        type: 'RECALL',
        external_ref: 'R-1',
        title: 'Synthetic recall',
        due_date: null,
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the dialog open and shows the error of a failed save', async () => {
    createMutation.mockRejectedValue(new Error('boom'))
    setup('OWNER')
    fireEvent.click(addButton()!)
    fireEvent.change(field(deVehicles.campaign.code), { target: { value: 'R-1' } })
    fireEvent.change(field(deVehicles.campaign.title), { target: { value: 'Synthetic recall' } })
    fireEvent.click(saveButton())

    expect((await screen.findByRole('alert')).textContent).not.toBe('')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})
