import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { MechanicNotificationsSheet } from './MechanicNotificationsSheet'

const mocks = vi.hoisted(() => ({
  devices: [] as Array<Record<string, unknown>>,
  devicesError: false,
  preferences: { enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'] as string[], quietStartMin: null, quietEndMin: null },
  updatePreferences: vi.fn(),
  enable: vi.fn(),
}))

vi.mock('@/features/push/push-device', () => ({
  PushPermissionError: class extends Error {},
  getPushSupport: () => 'ready',
  getNotificationPermission: () => 'default',
  getStoredDeviceId: () => null,
  enablePushOnThisDevice: mocks.enable,
  disablePushOnThisDevice: vi.fn(),
}))
vi.mock('@/api/push', () => ({
  PUSH_USER_EVENT_TYPES: ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER'],
  pushKeys: { devices: () => ['push', 'devices'] },
  usePushDevices: () => ({ data: mocks.devices }),
  usePushPreferences: () => ({ data: mocks.devicesError ? undefined : mocks.preferences }),
  useUpdatePushPreferences: () => ({ mutateAsync: mocks.updatePreferences, isPending: false }),
  useSendTestPush: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRevokePushDevice: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const t = deSettings.notifications

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MechanicNotificationsSheet onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MechanicNotificationsSheet (AUT-2212)', () => {
  beforeEach(() => {
    mocks.devices = []
    mocks.devicesError = false
    mocks.updatePreferences.mockReset().mockResolvedValue(undefined)
    mocks.enable.mockReset().mockResolvedValue({ id: 'device-1' })
  })

  it('lets a mechanic enable this device and shows the estimate approval as chosen', async () => {
    renderPage()

    expect(await screen.findByText( deWorkshop.mechanic.queue.notifications)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: t.device.enable }))

    await waitFor(() => expect(mocks.enable).toHaveBeenCalledTimes(1))
  })

  it('saves an event choice at once', async () => {
    renderPage()

    fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_TASK_WAITING_CUSTOMER.label) }))

    await waitFor(() =>
      expect(mocks.updatePreferences).toHaveBeenCalledWith({
        enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER'],
        quietStartMin: null,
        quietEndMin: null,
      }),
    )
  })

  it('keeps the event boxes disabled while the preferences are not loaded', async () => {
    mocks.devicesError = true
    renderPage()

    expect(await screen.findByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).toBeDisabled()
  })
})
