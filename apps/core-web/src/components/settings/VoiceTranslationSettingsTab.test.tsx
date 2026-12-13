import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import deSettings from '../../../../../locales/de/settings.json'
import { VoiceTranslationSettingsTab } from './VoiceTranslationSettingsTab'

const mockSettings = vi.hoisted(() => ({
  data: {
    targetLanguageCode: 'de',
    googleProjectId: 'test-project',
    googleLocation: 'global',
    hasGoogleCredential: false,
  },
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}))

const mockTest = vi.hoisted(() => vi.fn())

vi.mock('@/api/voice-translation', () => ({
  useVoiceTranslationSettings: () => mockSettings,
  useUpdateVoiceTranslationSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestVoiceTranslationConnection: () => ({ mutateAsync: mockTest, isPending: false }),
}))

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <VoiceTranslationSettingsTab />
    </QueryClientProvider>,
  )
}

describe('VoiceTranslationSettingsTab', () => {
  beforeEach(() => {
    mockSettings.data.hasGoogleCredential = false
    mockSettings.isError = false
    mockSettings.refetch.mockClear()
    mockTest.mockReset()
  })

  it('renders short status "Nicht konfiguriert" when credential is not configured', () => {
    mockSettings.data.hasGoogleCredential = false
    renderTab()

    expect(screen.getByTestId('integration-status-badge')).toHaveTextContent(deSettings.integration.status.notConfigured)
    expect(screen.queryByText(/Die Zugangsdaten werden verschlüsselt/)).not.toBeInTheDocument()
  })

  it('renders no status text when credential is configured (OK state)', () => {
    mockSettings.data.hasGoogleCredential = true
    renderTab()

    expect(screen.queryByText('Konfiguriert')).not.toBeInTheDocument()
    expect(screen.queryByText(deSettings.integration.status.notConfigured)).not.toBeInTheDocument()
  })

  it('renders info trigger with credential guidance', () => {
    renderTab()

    expect(
      screen.getByRole('button', { name: deSettings.voiceTranslation.credentialInfoAria }),
    ).toBeInTheDocument()
  })

  it('states what the translation is for and hints on the target language', () => {
    renderTab()

    expect(screen.getByText(deSettings.voiceTranslation.purpose)).toBeInTheDocument()
  })

  it.each([
    deSettings.voiceTranslation.targetLanguageInfoAria,
    deSettings.voiceTranslation.projectIdInfoAria,
    deSettings.voiceTranslation.locationInfoAria,
    deSettings.voiceTranslation.credentialInfoAria,
  ])('offers the field hint button "%s"', (name) => {
    renderTab()

    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })

  it('shows an error with retry instead of default values when loading fails', () => {
    mockSettings.isError = true
    renderTab()

    expect(screen.getByText(deSettings.voiceTranslation.loadFailed)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deSettings.voiceTranslation.save })).not.toBeInTheDocument()
    expect(screen.queryByTestId('integration-status-badge')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.retry }))
    expect(mockSettings.refetch).toHaveBeenCalledTimes(1)
  })

  it('names who is affected while the service is not configured', () => {
    renderTab()

    expect(screen.getByText(deSettings.voiceTranslation.dependentFeatures)).toBeInTheDocument()
    expect(screen.getByTestId('integration-status-badge')).toHaveTextContent(
      deSettings.integration.status.notConfigured,
    )
  })

  it('shows a connected status after a successful test', async () => {
    mockSettings.data.hasGoogleCredential = true
    mockTest.mockResolvedValue({ status: 'ok', code: 'ok', checkedAt: '2026-12-11T10:00:00.000Z' })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.integration.test }))

    expect(await screen.findByText(deSettings.integration.status.connected)).toBeInTheDocument()
    expect(screen.queryByText(/Verbindung funktioniert/)).not.toBeInTheDocument()
    expect(screen.getByTestId('integration-status-badge')).toHaveTextContent(
      deSettings.integration.status.connected,
    )
  })

  it('shows a plain error when Google rejects the credential', async () => {
    mockSettings.data.hasGoogleCredential = true
    mockTest.mockResolvedValue({ status: 'error', code: 'provider_rejected', checkedAt: '2026-12-11T10:00:00.000Z' })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.integration.test }))

    expect(await screen.findByText(deSettings.integration.result.provider_rejected)).toBeInTheDocument()
  })
})
