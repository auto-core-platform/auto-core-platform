import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { NotificationsSettingsTab } from './NotificationsSettingsTab'

const mocks = vi.hoisted(() => ({
  support: 'ready' as 'ready' | 'off' | 'install-required' | 'unsupported',
  permission: 'default' as NotificationPermission | 'unsupported',
  storedDeviceId: null as string | null,
  devices: [] as Array<Record<string, unknown>>,
  preferences: {
    enabledEvents: [] as string[],
    quietStartMin: null as number | null,
    quietEndMin: null as number | null,
    receivableEvents: undefined as string[] | undefined,
  },
  offered: [] as string[],
  enablePushOnThisDevice: vi.fn(),
  disablePushOnThisDevice: vi.fn(),
  updatePreferences: vi.fn(),
  sendTest: vi.fn(),
  revoke: vi.fn(),
}))

vi.mock('@/features/push/push-device', () => ({
  PushPermissionError: class extends Error {},
  getPushSupport: () => mocks.support,
  getNotificationPermission: () => mocks.permission,
  getStoredDeviceId: () => mocks.storedDeviceId,
  enablePushOnThisDevice: mocks.enablePushOnThisDevice,
  disablePushOnThisDevice: mocks.disablePushOnThisDevice,
}))
vi.mock('@/api/push', () => ({
  get PUSH_USER_EVENT_TYPES() {
    return mocks.offered
  },
  pushKeys: { devices: () => ['push', 'devices'] },
  usePushDevices: () => ({ data: mocks.devices }),
  usePushPreferences: () => ({ data: mocks.preferences }),
  useUpdatePushPreferences: () => ({ mutateAsync: mocks.updatePreferences, isPending: false }),
  useSendTestPush: () => ({ mutateAsync: mocks.sendTest, isPending: false }),
  useRevokePushDevice: () => ({ mutateAsync: mocks.revoke, isPending: false }),
}))

const t = deSettings.notifications

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <NotificationsSettingsTab />
    </QueryClientProvider>,
  )
}

describe('NotificationsSettingsTab', () => {
  beforeEach(() => {
    mocks.support = 'ready'
    mocks.offered = ['CUSTOMER_ESTIMATE_DECIDED', 'WORKSHOP_TASK_WAITING_CUSTOMER']
    mocks.permission = 'default'
    mocks.storedDeviceId = null
    mocks.devices = []
    mocks.preferences = { enabledEvents: [], quietStartMin: null, quietEndMin: null, receivableEvents: undefined }
    mocks.enablePushOnThisDevice.mockReset().mockResolvedValue({ id: 'device-1' })
    mocks.disablePushOnThisDevice.mockReset().mockResolvedValue(undefined)
    mocks.updatePreferences.mockReset().mockResolvedValue(undefined)
    mocks.sendTest.mockReset().mockResolvedValue({ id: 'o1' })
    mocks.revoke.mockReset().mockResolvedValue(undefined)
  })

  it('does not ask for the permission on load, only when the button is pressed', async () => {
    renderTab()

    expect(mocks.enablePushOnThisDevice).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t.device.enable }))

    await waitFor(() => expect(mocks.enablePushOnThisDevice).toHaveBeenCalledTimes(1))
  })

  it.each([
    ['off', t.device.off],
    ['install-required', t.device.installRequired],
    ['unsupported', t.device.unsupported],
  ] as const)('shows the %s explanation and no enable button', (support, text) => {
    mocks.support = support
    renderTab()

    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.device.enable })).not.toBeInTheDocument()
  })

  it('explains how to re-enable a denied permission instead of offering the button', () => {
    mocks.permission = 'denied'
    renderTab()

    expect(screen.getByText(t.device.denied)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.device.enable })).not.toBeInTheDocument()
  })

  it('offers to disable push on a registered browser', async () => {
    mocks.permission = 'granted'
    mocks.storedDeviceId = 'device-1'
    mocks.devices = [{ id: 'device-1', platform: 'DESKTOP', browser: 'chrome', installed: false, lastSeenAt: '2026-10-28T10:00:00.000Z', createdAt: '2026-10-28T09:00:00.000Z' }]
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: t.device.disable }))

    await waitFor(() => expect(mocks.disablePushOnThisDevice).toHaveBeenCalledTimes(1))
  })

  it('has every event off by default and saves a toggle at once', async () => {
    renderTab()

    const box = screen.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })
    expect(box).not.toBeChecked()
    fireEvent.click(box)

    await waitFor(() =>
      expect(mocks.updatePreferences).toHaveBeenCalledWith({
        enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'],
        quietStartMin: null,
        quietEndMin: null,
      }),
    )
  })

  it('names the recipients per event and offers the descriptions as hints', () => {
    renderTab()

    expect(screen.getAllByRole('button', { name: t.infoLabel })).toHaveLength(2)
    expect(
      screen.getByText(t.events.recipientsLine.replace('{{who}}', t.events.recipients.CUSTOMER_ESTIMATE_DECIDED)),
    ).toBeInTheDocument()
    expect(screen.queryByText(t.events.notRecipient)).not.toBeInTheDocument()
  })

  it('can switch the stock transfer events off and names the source site for them (AUT-3555)', async () => {
    mocks.preferences.enabledEvents = ['STOCK_TRANSFER_DISCREPANCY']
    mocks.offered = ['STOCK_TRANSFER_DISCREPANCY']
    renderTab()

    expect(
      screen.getByText(
        t.events.recipientsLineSource.replace('{{who}}', t.events.recipients.STOCK_TRANSFER_DISCREPANCY),
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(t.events.STOCK_TRANSFER_DISCREPANCY.label) }))

    await waitFor(() =>
      expect(mocks.updatePreferences).toHaveBeenCalledWith({
        enabledEvents: [],
        quietStartMin: null,
        quietEndMin: null,
      }),
    )
  })

  it('locks an event with the reason when the user is not among its recipients', () => {
    mocks.preferences.receivableEvents = ['CUSTOMER_ESTIMATE_DECIDED']
    renderTab()

    expect(screen.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: new RegExp(t.events.WORKSHOP_TASK_WAITING_CUSTOMER.label) })).toBeDisabled()
    expect(screen.getAllByText(t.events.notRecipient)).toHaveLength(1)
  })

  it('locks every event for a user without an employee record', () => {
    mocks.preferences.receivableEvents = []
    renderTab()

    expect(screen.getAllByText(t.events.notRecipient)).toHaveLength(1)
  })

  it('keeps an already saved event removable when the role no longer matches', () => {
    mocks.preferences.receivableEvents = []
    mocks.preferences.enabledEvents = ['CUSTOMER_ESTIMATE_DECIDED']
    renderTab()

    expect(screen.getByRole('checkbox', { name: new RegExp(t.events.CUSTOMER_ESTIMATE_DECIDED.label) })).toBeEnabled()
  })

  it.each([
    ['de', deSettings.notifications],
    ['en', enSettings.notifications],
  ] as const)('says in %s that quiet-hour messages arrive afterwards as one summary', async (language, texts) => {
    await i18n.changeLanguage(language)
    await ensureNamespaceLoaded('settings')
    renderTab()

    fireEvent.click(screen.getAllByRole('button', { name: texts.infoLabel })[1])

    expect((await screen.findAllByText(texts.quietHours.info)).length).toBeGreaterThan(0)
    await i18n.changeLanguage('de')
  })

  it('saves quiet hours as minutes after midnight', async () => {
    renderTab()

    fireEvent.click(screen.getByRole('checkbox', { name: t.quietHours.enabled }))

    await waitFor(() =>
      expect(mocks.updatePreferences).toHaveBeenCalledWith({ enabledEvents: [], quietStartMin: 1320, quietEndMin: 360 }),
    )
  })

  it('does not offer the test push without a registered device', () => {
    renderTab()

    expect(screen.getByRole('button', { name: t.test.send })).toBeDisabled()
    expect(screen.getByText(t.devices.empty)).toBeInTheDocument()
  })

  it('sends a test push and removes a device on request', async () => {
    mocks.devices = [{ id: 'device-9', platform: 'IOS', browser: 'safari', installed: true, lastSeenAt: '2026-10-28T10:00:00.000Z', createdAt: '2026-10-28T09:00:00.000Z' }]
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: t.test.send }))
    await waitFor(() => expect(mocks.sendTest).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: t.devices.remove }))
    await waitFor(() => expect(mocks.revoke).toHaveBeenCalledWith('device-9'))
  })
})
