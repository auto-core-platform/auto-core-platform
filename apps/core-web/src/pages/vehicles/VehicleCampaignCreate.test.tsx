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

  const fillRequired = () => {
    fireEvent.change(field(deVehicles.campaign.code), { target: { value: 'R-1' } })
    fireEvent.change(field(deVehicles.campaign.title), { target: { value: 'Synthetic recall' } })
  }
  const typeDue = (text: string) => {
    fireEvent.change(field(deVehicles.campaign.due), { target: { value: text } })
    fireEvent.blur(field(deVehicles.campaign.due))
  }

  it('sends a valid due date as ISO day', async () => {
    createMutation.mockResolvedValue({})
    setup('OWNER', '/vehicles/v-1?action=vehicle.campaignAdd')
    fillRequired()
    typeDue('31.03.2027')
    fireEvent.click(saveButton())

    await waitFor(() => expect(createMutation).toHaveBeenCalledWith(expect.objectContaining({ due_date: '2027-03-31' })))
  })

  it.each([
    ['a day that does not exist', ['31.02.2027']],
    // Two-digit years are completed on blur (AUT-3256), so three digits are what stays incomplete.
    ['an incomplete day', ['31.03.202']],
    ['a valid day edited to an invalid one', ['31.03.2027', '31.03.202']],
  ])('keeps the text and sends nothing for %s', (_case, texts) => {
    setup('OWNER', '/vehicles/v-1?action=vehicle.campaignAdd')
    fillRequired()
    texts.forEach(typeDue)

    expect(field(deVehicles.campaign.due)).toHaveProperty('value', texts.at(-1))
    expect(saveButton()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(deVehicles.campaign.dueInvalid)
    fireEvent.click(saveButton())
    expect(createMutation).not.toHaveBeenCalled()
  })
})
