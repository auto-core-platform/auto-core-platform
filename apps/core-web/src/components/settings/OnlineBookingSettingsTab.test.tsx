import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { OnlineBookingSettingsTab } from './OnlineBookingSettingsTab'

const mockFetchJsonWithAuth = vi.fn()
const mockSession = { role: 'ADMIN' as FixtureRole }

vi.mock('@/api/api-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/api-error')>()
  return { ...actual, fetchJsonWithAuth: (...args: unknown[]) => mockFetchJsonWithAuth(...args) }
})

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mockSession.role),
  useRetryAccess: vi.fn(),
}))

const type57a = {
  id: 'type-1',
  name: '§57a-Begutachtung',
  defaultDurationMinutes: 60,
  isOnlineBookable: true,
  isActive: true,
  sortOrder: 1,
}

const defaultRules = { minLeadHours: 24, maxDaysAhead: 42, dailyOnlineCap: 4, onlineSharePercent: 50, holdTtlHours: 24 }

function serve(
  settings: {
    enabled: boolean
    publicSlug: string | null
    emailDeliveryAvailable?: boolean
    openRequestCount?: number
    slotMinutes?: number | null
    sites?: { siteId: string; name: string; publicSlug: string | null; isActive: boolean }[]
    rules?: typeof defaultRules | null
    privacyNoticeUrl?: string | null
  },
  types = [type57a],
) {
  mockFetchJsonWithAuth.mockImplementation(async (url: string, _fallback: unknown, init?: { method?: string }) => {
    if (url === '/api/online-booking/settings') {
      const sites = settings.enabled
        ? (settings.sites ?? [{ siteId: 'site-1', name: 'Wien', publicSlug: settings.publicSlug, isActive: true }])
        : []
      return {
        emailDeliveryAvailable: true,
        openRequestCount: 0,
        slotMinutes: settings.enabled ? 30 : null,
        rules: settings.enabled ? defaultRules : null,
        ...settings,
        sites,
        siteId: settings.enabled ? 'site-1' : null,
        siteName: sites.find((site) => site.isActive)?.name ?? null,
      }
    }
    if (url === '/api/online-booking/appointment-types' && init?.method === 'POST') {
      return { ...type57a, id: 'type-2' }
    }
    return types
  })
}

function renderTab() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <OnlineBookingSettingsTab />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('OnlineBookingSettingsTab', () => {
  beforeEach(() => {
    mockSession.role = 'ADMIN'
  })
  afterEach(() => {
    cleanup()
    mockFetchJsonWithAuth.mockReset()
  })

  it('shows only the switch while online booking is off', async () => {
    serve({ enabled: false, publicSlug: null })
    renderTab()

    const toggle = await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' })
    expect(toggle).not.toBeChecked()
    expect(screen.queryByTestId('online-booking-link')).not.toBeInTheDocument()
    expect(screen.queryByTestId('online-booking-types')).not.toBeInTheDocument()
    // AUT-3782: the way to the Sperrvermerk while the navigation entry is gone.
    expect(screen.getByRole('link', { name: 'Erledigte Buchungsanfragen' })).toHaveAttribute(
      'href',
      '/workshop/booking-requests?tab=done',
    )
  })

  it('warns before activation while no email can be sent', async () => {
    serve({ enabled: false, publicSlug: null, emailDeliveryAvailable: false })
    renderTab()

    expect(await screen.findByTestId('online-booking-email-off')).toHaveTextContent('E-Mail-Versand aus – Kunden erhalten keinen Code')
  })

  it('shows no email warning while sending works', async () => {
    serve({ enabled: false, publicSlug: null })
    renderTab()

    await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' })
    expect(screen.queryByTestId('online-booking-email-off')).not.toBeInTheDocument()
  })

  it('sends enabled=true when an admin flips the switch', async () => {
    serve({ enabled: false, publicSlug: null })
    renderTab()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' }))

    await waitFor(() => {
      const patch = mockFetchJsonWithAuth.mock.calls.find(
        (call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH',
      )
      expect(JSON.parse((patch?.[2] as { body: string }).body)).toEqual({ enabled: true })
    })
  })

  const patchCalls = () =>
    mockFetchJsonWithAuth.mock.calls.filter((call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH')

  it('asks with the number of open requests before switching off, and sends enabled=false only on confirm', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd', openRequestCount: 2 })
    renderTab()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' }))

    const dialog = await screen.findByTestId('online-booking-disable-dialog')
    expect(dialog).toHaveTextContent('2 offene Anfragen werden abgesagt')
    expect(patchCalls()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Ausschalten und absagen' }))
    await waitFor(() => {
      expect(JSON.parse((patchCalls()[0][2] as { body: string }).body)).toEqual({ enabled: false })
    })
  })

  it('keeps online booking on when the switch-off question is cancelled', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd', openRequestCount: 1 })
    renderTab()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' }))
    expect(await screen.findByTestId('online-booking-disable-dialog')).toHaveTextContent('1 offene Anfrage wird abgesagt')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))

    await waitFor(() => expect(screen.queryByTestId('online-booking-disable-dialog')).not.toBeInTheDocument())
    expect(patchCalls()).toHaveLength(0)
    expect(screen.getByRole('checkbox', { name: 'Online-Buchung aktiv' })).toBeChecked()
  })

  it('switches off without a question when no request is open', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd', openRequestCount: 0 })
    renderTab()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' }))
    await waitFor(() => expect(patchCalls()).toHaveLength(1))
    expect(screen.queryByTestId('online-booking-disable-dialog')).not.toBeInTheDocument()
  })

  it('shows the booking link and the types when on', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    expect(await screen.findByTestId('online-booking-link-value')).toHaveTextContent('/book/werkstatt-ab12cd')
    expect(await screen.findByText('§57a-Begutachtung')).toBeVisible()
    expect(screen.getByText('60 Min.')).toBeVisible()
  })

  it('shows the customer duration in the list and the dialog', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' }, [{ ...type57a, name: 'Reifenwechsel', defaultDurationMinutes: 45 }])
    renderTab()

    expect(await screen.findByText('Reifenwechsel')).toBeVisible()
    expect(screen.getByText('45 Min.')).toBeVisible()
    expect(screen.getByText('Kunden: 60 Min.')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Terminart' }))
    const duration = await screen.findByLabelText('Dauer (Min.)')
    expect(screen.queryByText(/Kunden sehen/)).not.toBeInTheDocument()
    fireEvent.change(duration, { target: { value: '45' } })
    expect(screen.getByText('Kunden sehen 60 Min. (Raster 30 Min.)')).toBeVisible()
    fireEvent.change(duration, { target: { value: '30' } })
    expect(screen.queryByText(/Kunden sehen/)).not.toBeInTheDocument()
  })

  it('explains an invalid duration with the allowed range', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    fireEvent.click(await screen.findByRole('button', { name: 'Terminart' }))
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Test' } })
    fireEvent.change(screen.getByLabelText('Dauer (Min.)'), { target: { value: '0' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Erlaubt: 1–600 Min.')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Erlaubt: 1–600 Min.')
    expect(screen.getByLabelText('Dauer (Min.)')).toHaveAttribute('aria-invalid', 'true')
  })

  it('opens the booking page in a new tab', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    const open = await screen.findByTestId('online-booking-link-open')
    expect(open).toHaveAttribute('href', expect.stringContaining('/book/werkstatt-ab12cd'))
    expect(open).toHaveAttribute('target', '_blank')
    expect(open).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('creates a type from the dialog', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    fireEvent.click(await screen.findByRole('button', { name: 'Terminart' }))
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: '§57a' } })
    fireEvent.change(screen.getByLabelText('Dauer (Min.)'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      const post = mockFetchJsonWithAuth.mock.calls.find(
        (call) => (call[2] as { method?: string } | undefined)?.method === 'POST',
      )
      expect(JSON.parse((post?.[2] as { body: string }).body)).toEqual({
        name: '§57a',
        defaultDurationMinutes: 60,
        isOnlineBookable: false,
        requiredBayKind: null,
      })
    })
  })

  it('lets an admin set the slug of a site that has none yet', async () => {
    serve({ enabled: true, publicSlug: null })
    renderTab()

    fireEvent.change(await screen.findByLabelText('Kennung'), { target: { value: 'zweitstandort' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => {
      const patch = mockFetchJsonWithAuth.mock.calls.find(
        (call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH',
      )
      expect(JSON.parse((patch?.[2] as { body: string }).body)).toEqual({ publicSlug: 'zweitstandort' })
    })
    expect(screen.queryByTestId('online-booking-link-value')).not.toBeInTheDocument()
  })

  const twoSites = [
    { siteId: 'site-1', name: 'Graz', publicSlug: null, isActive: true },
    { siteId: 'site-2', name: 'Wien', publicSlug: 'wien-ab12cd', isActive: false },
  ]

  it('names the site and every site state, and creates the missing link', async () => {
    serve({ enabled: true, publicSlug: null, sites: twoSites })
    renderTab()

    const graz = await screen.findByTestId('online-booking-site-site-1')
    expect(graz).toHaveTextContent('Graz')
    expect(graz).toHaveTextContent('Nicht eingerichtet')
    expect(graz).toHaveTextContent('Aktueller Standort')
    expect(screen.getByTestId('online-booking-site-site-2')).toHaveTextContent('/book/wien-ab12cd')
    expect(screen.getByText('Buchungslink: Graz')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Link anlegen' }))
    await waitFor(() => expect(JSON.parse((patchCalls()[0][2] as { body: string }).body)).toEqual({ createLink: true }))
  })

  it('names the affected sites before switching off, even without open requests', async () => {
    serve({ enabled: true, publicSlug: null, sites: twoSites })
    renderTab()

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' }))
    expect(await screen.findByTestId('online-booking-disable-dialog')).toHaveTextContent('Graz, Wien')
    expect(screen.getByRole('button', { name: 'Ausschalten' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Ausschalten und absagen' })).not.toBeInTheDocument()
    expect(patchCalls()).toHaveLength(0)
  })

  it('offers no link creation to advisors', async () => {
    mockSession.role = 'SALES'
    serve({ enabled: true, publicSlug: null, sites: twoSites })
    renderTab()

    await screen.findByTestId('online-booking-site-site-1')
    expect(screen.queryByRole('button', { name: 'Link anlegen' })).not.toBeInTheDocument()
  })

  it('converts the input live and previews the future link', async () => {
    serve({ enabled: true, publicSlug: null })
    renderTab()

    const input = await screen.findByLabelText('Kennung')
    fireEvent.change(input, { target: { value: 'Autohaus Müller' } })

    expect(input).toHaveValue('autohaus-mueller')
    expect(screen.getByTestId('online-booking-link-preview')).toHaveTextContent('/book/autohaus-mueller')
    expect(screen.getByText('Erlaubt: a–z, 0–9, Bindestrich (3–48 Zeichen).')).toBeInTheDocument()
  })

  it('asks before an existing slug is changed and keeps it when cancelled', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    fireEvent.change(await screen.findByLabelText('Kennung'), { target: { value: 'Autohaus Müller' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    const dialog = await screen.findByTestId('online-booking-slug-dialog')
    expect(dialog).toHaveTextContent('Der bisherige Link funktioniert dann nicht mehr.')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(
      mockFetchJsonWithAuth.mock.calls.some((call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH'),
    ).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Kennung ändern' }))
    await waitFor(() => {
      const patch = mockFetchJsonWithAuth.mock.calls.find(
        (call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH',
      )
      expect(JSON.parse((patch?.[2] as { body: string }).body)).toEqual({ publicSlug: 'autohaus-mueller' })
    })
  })

  it('shows the normalized link in the dialog and the reason under a too-short slug (AUT-2606)', async () => {
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    const input = await screen.findByLabelText('Kennung')
    expect(document.getElementById('online-booking-slug-reason')).toBeNull()
    fireEvent.change(input, { target: { value: 'a' } })
    expect(document.getElementById('online-booking-slug-reason')).toHaveTextContent('Mindestens 3 Zeichen')
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()

    fireEvent.change(input, { target: { value: 'A b' } })
    expect(document.getElementById('online-booking-slug-reason')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByTestId('online-booking-slug-dialog-preview')).toHaveTextContent('/book/a-b')
  })

  it('shows a field error with the specific message when the slug is taken', async () => {
    mockFetchJsonWithAuth.mockImplementation(async (url: string, _fallback: unknown, init?: { method?: string }) => {
      if (url === '/api/online-booking/settings' && init?.method === 'PATCH') {
        throw Object.assign(new Error('conflict'), {
          status: 409,
          data: { code: 'ONLINE_BOOKING_SLUG_TAKEN', message: 'This booking link is already in use.' },
        })
      }
      if (url === '/api/online-booking/settings') {
        return {
          enabled: true,
          publicSlug: null,
          siteId: 'site-1',
          siteName: 'Wien',
          sites: [{ siteId: 'site-1', name: 'Wien', publicSlug: null, isActive: true }],
          rules: defaultRules,
          emailDeliveryAvailable: true,
          openRequestCount: 0,
        }
      }
      return [type57a]
    })
    renderTab()

    fireEvent.change(await screen.findByLabelText('Kennung'), { target: { value: 'vergeben' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(await screen.findByTestId('online-booking-slug-error')).toHaveTextContent(
      'Dieser Buchungslink ist bereits vergeben.',
    )
  })

  it('AUT-3453: WHEN SALES opens the appointment types THEN they are listed without add, edit and deactivate buttons', async () => {
    mockSession.role = 'SALES'
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    expect(await screen.findByText('§57a-Begutachtung')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Terminart' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Deaktivieren' })).not.toBeInTheDocument()
  })

  it('keeps the switch and slug editor read-only for advisors', async () => {
    mockSession.role = 'SALES'
    serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
    renderTab()

    expect(await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' })).toBeDisabled()
    await screen.findByTestId('online-booking-link-value')
    expect(screen.queryByLabelText('Kennung')).not.toBeInTheDocument()
  })

  it('shows a retry state when loading fails', async () => {
    mockFetchJsonWithAuth.mockRejectedValue(new Error('boom'))
    renderTab()

    expect(await screen.findByText('Online-Buchung konnte nicht geladen werden.')).toBeVisible()
  })
  describe('booking rules (AUT-2181)', () => {
    it('shows the five rules with their current values and sends only changed ones', async () => {
      serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
      renderTab()

      const lead = await screen.findByLabelText('Vorlauf (Std.)')
      expect(lead).toHaveValue(24)
      expect(screen.getByLabelText('Horizont (Tage)')).toHaveValue(42)
      expect(screen.getByLabelText('Max. Online-Termine/Tag')).toHaveValue(4)
      expect(screen.getByLabelText('Kapazitätsanteil (%)')).toHaveValue(50)
      expect(screen.getByLabelText('Reservierung (Std.)')).toHaveValue(24)

      const save = screen.getByRole('button', { name: 'Regeln speichern' })
      expect(save).toBeDisabled()
      fireEvent.change(lead, { target: { value: '48' } })
      fireEvent.click(save)

      await waitFor(() => expect(JSON.parse((patchCalls()[0][2] as { body: string }).body)).toEqual({ minLeadHours: 48 }))
    })

    it('blocks saving values outside the bounds', async () => {
      serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
      renderTab()

      fireEvent.change(await screen.findByLabelText('Reservierung (Std.)'), { target: { value: '1' } })
      expect(screen.getByLabelText('Reservierung (Std.)')).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('button', { name: 'Regeln speichern' })).toBeDisabled()
    })

    const rules = () => within(screen.getByTestId('online-booking-rules'))

    it('shows the bookable window and a visible reason while the save button is disabled (AUT-2630)', async () => {
      serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
      renderTab()

      expect(await screen.findByTestId('online-booking-window')).toHaveTextContent(/^Buchbar ab .+ bis .+$/)
      expect(rules().getByTestId('disabled-reason')).toHaveTextContent('Noch nichts geändert')
      expect(screen.getByRole('button', { name: 'Regeln speichern' })).toHaveAttribute(
        'aria-describedby',
        rules().getByTestId('disabled-reason').id,
      )

      fireEvent.change(screen.getByLabelText('Vorlauf (Std.)'), { target: { value: '48' } })
      expect(rules().queryByTestId('disabled-reason')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Regeln speichern' })).toBeEnabled()
    })

    it('blocks a lead time beyond the horizon and names the reason at the field (AUT-2630)', async () => {
      serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
      renderTab()

      fireEvent.change(await screen.findByLabelText('Vorlauf (Std.)'), { target: { value: '720' } })
      fireEvent.change(screen.getByLabelText('Horizont (Tage)'), { target: { value: '7' } })
      expect(screen.getByLabelText('Vorlauf (Std.)')).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getAllByText('Vorlauf liegt jenseits des Horizonts')).toHaveLength(1)
      expect(screen.queryByTestId('online-booking-window')).not.toBeInTheDocument()
      expect(rules().getByTestId('disabled-reason')).toHaveTextContent('Vorlauf größer als Horizont')
      expect(screen.getByRole('button', { name: 'Regeln speichern' })).toBeDisabled()
    })

    it('shows the rules read-only without manage rights', async () => {
      mockSession.role = 'SALES'
      serve({ enabled: true, publicSlug: 'werkstatt-ab12cd' })
      renderTab()

      expect(await screen.findByLabelText('Vorlauf (Std.)')).toBeDisabled()
      expect(screen.queryByRole('button', { name: 'Regeln speichern' })).not.toBeInTheDocument()
    })

    it('shows no rules while online booking is off', async () => {
      serve({ enabled: false, publicSlug: null })
      renderTab()

      await screen.findByRole('checkbox', { name: 'Online-Buchung aktiv' })
      expect(screen.queryByTestId('online-booking-rules')).not.toBeInTheDocument()
    })
  })
})

describe('OnlineBookingSettingsTab privacy link (AUT-3794)', () => {
  const settings = { enabled: true, publicSlug: 'nord', privacyNoticeUrl: null as string | null }

  beforeEach(() => {
    mockSession.role = 'ADMIN'
    mockFetchJsonWithAuth.mockReset()
  })
  afterEach(cleanup)

  const input = () => screen.findByLabelText('Datenschutzerklärung (Link)')
  const save = () => screen.getByRole('button', { name: 'Link speichern' })
  const patches = () =>
    mockFetchJsonWithAuth.mock.calls.filter(([, , init]) => (init as RequestInit | undefined)?.method === 'PATCH')

  it('saves an entered link', async () => {
    serve(settings)
    renderTab()
    fireEvent.change(await input(), { target: { value: ' https://example.at/datenschutz ' } })
    fireEvent.click(save())
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(JSON.parse((patches()[0][2] as RequestInit).body as string)).toEqual({
      privacyNoticeUrl: 'https://example.at/datenschutz',
    })
  })

  it('removes a stored link when the field is emptied', async () => {
    serve({ ...settings, privacyNoticeUrl: 'https://example.at/datenschutz' })
    renderTab()
    const field = await input()
    expect((field as HTMLInputElement).value).toBe('https://example.at/datenschutz')
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.click(save())
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(JSON.parse((patches()[0][2] as RequestInit).body as string)).toEqual({ privacyNoticeUrl: null })
  })

  it('says why an unchanged or a non-web link cannot be saved', async () => {
    serve(settings)
    renderTab()
    const field = await input()
    expect(save()).toBeDisabled()
    expect(screen.getByText('Keine Änderung', { selector: '#online-booking-privacy-reason' })).toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } })
    expect(save()).toBeDisabled()
    expect(screen.getByText('Bitte eine Adresse mit https:// eingeben')).toBeInTheDocument()
  })
})
