import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppointmentMailPreview } from './AppointmentMailPreview'
import { PlannerConfirmationOption } from './planner/PlannerConfirmationOption'
import { PlannerRescheduleNoticeDialog } from './planner/PlannerRescheduleNoticeDialog'

const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const mail = { subject: 'Terminbestätigung WO-1', text: 'Termin: Donnerstag, 14.01.2027, 10:00 Uhr\nKennzeichen: W-10037T' }
const request = { kind: 'reschedule', orderId: 'order-1' } as const

const respond = (body: unknown, ok = true) =>
  fetchWithAuth.mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body, text: async () => '' })

const renderIn = (ui: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

const show = () => fireEvent.click(screen.getByRole('button', { name: /Mail anzeigen|Show email/ }))

describe('AppointmentMailPreview (AUT-4132)', () => {
  beforeEach(() => respond(mail))
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads the mail only once it is opened and shows subject and text as sent', async () => {
    renderIn(<AppointmentMailPreview request={request} />)
    expect(fetchWithAuth).not.toHaveBeenCalled()

    show()

    const preview = await screen.findByTestId('appointment-mail-preview')
    expect(preview).toHaveTextContent(mail.subject)
    expect(preview).toHaveTextContent('Kennzeichen: W-10037T')
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/workshop/orders/order-1/reschedule-notice/preview')
    fireEvent.click(screen.getByRole('button', { name: /Mail ausblenden|Hide email/ }))
    expect(screen.queryByTestId('appointment-mail-preview')).toBeNull()
  })

  it('says when no mail can be built', async () => {
    respond({ subject: null, text: null })
    renderIn(<AppointmentMailPreview request={request} />)
    show()
    expect(await screen.findByText(/Keine Mail möglich|No email possible/)).toBeInTheDocument()
  })

  it('reports a failed preview', async () => {
    respond({}, false)
    renderIn(<AppointmentMailPreview request={request} />)
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Vorschau nicht verfügbar|Preview unavailable/)
  })

  it('previews the booking of the planner form under the confirmation option', async () => {
    const body = { vehicleId: 'v-1', startAt: '2027-01-14T09:00:00.000Z', reportedIssue: 'Service' }
    renderIn(
      <PlannerConfirmationOption
        visible
        contact={{ eligible: true, email: 'kunde@example.com' }}
        checked
        onCheckedChange={vi.fn()}
        startAt={body.startAt}
        timezone="Europe/Vienna"
        mail={body}
      />,
    )
    show()
    await screen.findByTestId('appointment-mail-preview')
    expect(fetchWithAuth).toHaveBeenCalledWith(
      '/api/workshop/appointment-confirmation/preview',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }),
    )
  })

  it('sends one request after typing pauses and keeps the old text until the new one arrives', async () => {
    const client = new QueryClient()
    const option = (reportedIssue: string) => (
      <QueryClientProvider client={client}>
        <PlannerConfirmationOption
          visible
          contact={{ eligible: true, email: 'kunde@example.com' }}
          checked
          onCheckedChange={vi.fn()}
          startAt="2027-01-14T09:00:00.000Z"
          timezone="Europe/Vienna"
          mail={{ vehicleId: 'v-1', startAt: '2027-01-14T09:00:00.000Z', reportedIssue }}
        />
      </QueryClientProvider>
    )
    const view = render(option(''))
    show()
    const preview = await screen.findByTestId('appointment-mail-preview')
    let answer: (response: unknown) => void = () => {}
    fetchWithAuth.mockReturnValue(new Promise((resolve) => (answer = resolve)))

    for (const typed of ['B', 'Br', 'Bremsen']) view.rerender(option(typed))

    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(2))
    expect(JSON.parse(fetchWithAuth.mock.calls[1][1].body as string)).toMatchObject({ reportedIssue: 'Bremsen' })
    expect(preview).toHaveTextContent(mail.subject)

    answer({ ok: true, status: 200, json: async () => ({ ...mail, text: 'Anlass: Bremsen' }) })
    await waitFor(() => expect(preview).toHaveTextContent('Anlass: Bremsen'))
  })

  it('offers the preview of the moved appointment in "Kunde informieren"', async () => {
    renderIn(
      <PlannerRescheduleNoticeDialog
        target={{ orderId: 'order-1', orderNumber: 'WO-1', customerName: null }}
        onClose={vi.fn()}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Mail anzeigen|Show email/ }))
    expect(await screen.findByTestId('appointment-mail-preview')).toHaveTextContent('W-10037T')
  })
})
