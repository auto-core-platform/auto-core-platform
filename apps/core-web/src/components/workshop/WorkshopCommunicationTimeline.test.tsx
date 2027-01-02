import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import * as communicationsApi from '@/api/workshop-communications'
import type { WorkshopOrderCommunication } from '@/api/workshop-communications'
import { WorkshopCommunicationTimeline, describeCommunication } from './WorkshopCommunicationTimeline'

vi.mock('@/api/workshop-communications', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-communications')>('@/api/workshop-communications')
  return { ...actual, useWorkshopOrderCommunications: vi.fn() }
})

const useCommunications = vi.mocked(communicationsApi.useWorkshopOrderCommunications)

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

function entry(overrides: Partial<WorkshopOrderCommunication> = {}): WorkshopOrderCommunication {
  return {
    id: 'outbox-1',
    kind: 'ESTIMATE_EMAIL',
    channel: 'EMAIL',
    version: 1,
    occurred_at: '2026-10-10T08:05:00.000Z',
    status: 'SENT',
    decision: null,
    actor_name: null,
    ...overrides,
  }
}

/** The hook's result for one state. Only the fields the component reads are set. */
function queryState(state: { isPending?: boolean; isError?: boolean; data?: WorkshopOrderCommunication[]; refetch?: () => unknown }) {
  return {
    isPending: false,
    isError: false,
    data: undefined,
    refetch: vi.fn(),
    ...state,
  } as unknown as ReturnType<typeof communicationsApi.useWorkshopOrderCommunications>
}

describe('WorkshopCommunicationTimeline', () => {
  beforeEach(() => {
    useCommunications.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('says who agreed on the phone and that the estimate was not sent', () => {
    useCommunications.mockReturnValue(
      queryState({
        data: [
          entry({
            id: 'approval-phone',
            kind: 'ESTIMATE_APPROVAL',
            channel: 'PHONE',
            status: null,
            decision: 'APPROVED',
            customer_name: 'Erika Musterfrau',
            without_send: true,
          }),
        ],
      }),
    )

    render(<WorkshopCommunicationTimeline orderId="order-1" />)

    expect(screen.getByRole('listitem')).toHaveTextContent(/Erika Musterfrau hat .*zugestimmt, ohne Versand/)
  })

  it.each([
    ['the first read is pending', { isPending: true }],
    ['the customer has not been written to or decided yet', { data: [] }],
  ])('shows no card while %s', (_case, state) => {
    useCommunications.mockReturnValue(queryState(state))

    const { container } = render(<WorkshopCommunicationTimeline orderId="order-1" />)

    expect(container).toBeEmptyDOMElement()
  })

  it('offers a retry when the timeline cannot be read', () => {
    const refetch = vi.fn()
    useCommunications.mockReturnValue(queryState({ isError: true, refetch }))

    render(<WorkshopCommunicationTimeline orderId="order-1" />)

    // Under the card title (h2) the error title is h3, so the page outline has no skipped level.
    expect(
      screen.getByRole('heading', { level: 3, name: 'Kommunikation konnte nicht geladen werden.' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('lists each entry in German, in the order it was given, with the time in Vienna', () => {
    useCommunications.mockReturnValue(
      queryState({
        data: [
          entry({
            id: 'approval-1',
            kind: 'ESTIMATE_APPROVAL',
            channel: 'LINK',
            decision: 'APPROVED',
            status: null,
            occurred_at: '2026-10-11T07:30:00.000Z',
          }),
          entry({ id: 'outbox-1', occurred_at: '2026-10-10T08:05:00.000Z' }),
        ],
      }),
    )

    render(<WorkshopCommunicationTimeline orderId="order-1" />)

    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Der Kunde hat den Kostenvoranschlag (Version 1) über den Link beauftragt')).toBeInTheDocument()
    expect(items[0]).toHaveTextContent('11.10.2026, 09:30')
    expect(within(items[1]).getByText('Der Kostenvoranschlag (Version 1) wurde per E-Mail gesendet')).toBeInTheDocument()
    expect(items[1]).toHaveTextContent('10.10.2026, 10:05')
  })

  it('marks an overrun detection and a customer notice with the warning icon', () => {
    useCommunications.mockReturnValue(
      queryState({
        data: [
          entry({ id: 'overrun-1', kind: 'OVERRUN_NOTIFICATION', channel: 'PHONE', status: null }),
          entry({ id: 'overrun-1', kind: 'OVERRUN_DETECTED', channel: null, status: null }),
        ],
      }),
    )

    const { container } = render(<WorkshopCommunicationTimeline orderId="order-1" />)

    const items = screen.getAllByRole('listitem')
    expect(within(items[0]).getByText('Der Kunde wurde über den Mehrbedarf gegenüber dem Kostenvoranschlag (Version 1) informiert (Telefon)')).toBeInTheDocument()
    expect(within(items[1]).getByText('Mehrbedarf gegenüber dem Kostenvoranschlag (Version 1) festgestellt')).toBeInTheDocument()
    expect(container.querySelectorAll('.text-warning')).toHaveLength(2)
  })
})

describe('estimate handover without email', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows version, sender and time of a send without email', () => {
    useCommunications.mockReturnValue(
      queryState({
        data: [
          entry({
            id: 'version-2',
            kind: 'ESTIMATE_HANDOVER',
            channel: null,
            version: 2,
            status: null,
            actor_name: 'Anna Berger',
            occurred_at: '2026-12-06T06:16:00.000Z',
          }),
        ],
      }),
    )

    render(<WorkshopCommunicationTimeline orderId="order-1" />)

    const [item] = screen.getAllByRole('listitem')
    expect(
      within(item).getByText('Der Kostenvoranschlag (Version 2) wurde ohne E-Mail übergeben (von Anna Berger)'),
    ).toBeInTheDocument()
    expect(item).toHaveTextContent('06.12.2026, 07:16')
  })

  it('leaves the sender out when it is unknown', () => {
    expect(describeCommunication(entry({ kind: 'ESTIMATE_HANDOVER', channel: null, status: null, version: 1 }))).toBe(
      'Der Kostenvoranschlag (Version 1) wurde ohne E-Mail übergeben',
    )
  })
})

describe('describeCommunication', () => {
  it.each<[WorkshopOrderCommunication, string]>([
    [entry({ status: 'QUEUED' }), 'Der Kostenvoranschlag (Version 1) wird per E-Mail versendet'],
    [entry({ status: 'SENT' }), 'Der Kostenvoranschlag (Version 1) wurde per E-Mail gesendet'],
    [entry({ status: 'FAILED' }), 'Die E-Mail mit dem Kostenvoranschlag (Version 1) konnte nicht gesendet werden'],
    [entry({ status: 'SUPPRESSED' }), 'Die E-Mail mit dem Kostenvoranschlag (Version 1) wurde nicht gesendet'],
    [entry({ status: 'SENT', version: null }), 'Der Kostenvoranschlag wurde per E-Mail gesendet'],
    [
      entry({ kind: 'ESTIMATE_APPROVAL', channel: 'LINK', decision: 'APPROVED', status: null }),
      'Der Kunde hat den Kostenvoranschlag (Version 1) über den Link beauftragt',
    ],
    [
      entry({ kind: 'ESTIMATE_APPROVAL', channel: 'LINK', decision: 'DECLINED', status: null }),
      'Der Kunde hat den Kostenvoranschlag (Version 1) über den Link abgelehnt',
    ],
    [
      entry({ kind: 'ESTIMATE_APPROVAL', channel: null, decision: 'DECLINED', status: null }),
      'Der Kunde hat den Kostenvoranschlag (Version 1) über den Link abgelehnt',
    ],
    [
      entry({ kind: 'ESTIMATE_APPROVAL', channel: 'ADVISOR_RECORDED', decision: 'APPROVED', status: null }),
      'Die Beauftragung des Kostenvoranschlags (Version 1) wurde vom Berater erfasst',
    ],
    [
      entry({ kind: 'ESTIMATE_APPROVAL', channel: 'ADVISOR_RECORDED', decision: 'DECLINED', status: null }),
      'Die Ablehnung des Kostenvoranschlags (Version 1) wurde vom Berater erfasst',
    ],
    [
      entry({ kind: 'READY_EMAIL', status: 'SENT' }),
      'Die Abholbenachrichtigung wurde per E-Mail gesendet',
    ],
    [
      entry({ kind: 'APPOINTMENT_CONFIRMATION_EMAIL', status: 'SENT' }),
      'Die Terminbestätigung wurde per E-Mail gesendet',
    ],
  ])('describes %j in German', (row, expected) => {
    expect(describeCommunication(row)).toBe(expected)
  })
})

describe('describeCommunication for AUT-355 entries', () => {
  it('describes an advisor-recorded phone decision with its channel', () => {
    expect(
      describeCommunication(
        entry({
          id: 'a1',
          kind: 'ESTIMATE_APPROVAL',
          channel: 'PHONE',
          version: 2,
          occurred_at: '2026-10-12T08:00:00.000Z',
          status: null,
          decision: 'APPROVED',
        }),
      ),
    ).toBe('Die Beauftragung des Kostenvoranschlags (Version 2) wurde vom Berater erfasst (Telefon)')
  })

  it('names the customer who confirmed on the device at the counter', () => {
    expect(
      describeCommunication(
        entry({
          kind: 'ESTIMATE_APPROVAL',
          channel: 'IN_PERSON',
          decision: 'APPROVED',
          status: null,
          customer_name: 'Maria Muster',
        }),
      ),
    ).toBe('Der Kunde Maria Muster hat den Kostenvoranschlag (Version 1) am Gerät beauftragt')
    expect(
      describeCommunication(
        entry({
          kind: 'ESTIMATE_APPROVAL',
          channel: 'IN_PERSON',
          decision: 'DECLINED',
          status: null,
          customer_name: 'Maria Muster',
        }),
      ),
    ).toBe('Der Kunde Maria Muster hat den Kostenvoranschlag (Version 1) am Gerät abgelehnt')
  })

  it('describes an advisor-recorded refusal by email with its channel', () => {
    expect(
      describeCommunication(
        entry({ kind: 'ESTIMATE_APPROVAL', channel: 'EMAIL', decision: 'DECLINED', status: null }),
      ),
    ).toBe('Die Ablehnung des Kostenvoranschlags (Version 1) wurde vom Berater erfasst (E-Mail)')
  })

  it.each([
    ['Sam Berater', 'Sam Berater hat die Entscheidung zu dem Kostenvoranschlag (Version 1) zurückgenommen'],
    [null, 'Die Entscheidung zu dem Kostenvoranschlag (Version 1) wurde zurückgenommen'],
  ])('describes a withdrawn decision, actor %s (AUT-3892)', (actor, sentence) => {
    const text = describeCommunication(
      entry({ kind: 'ESTIMATE_APPROVAL_REVOKED', channel: null, decision: 'APPROVED', actor_name: actor, version: 1, status: null }),
    )
    expect(text).toBe(sentence)
  })

  it('describes a withdrawal by the customer with its own icon (AUT-4239)', () => {
    const withdrawal = entry({ id: 'a1:withdrawn', kind: 'ESTIMATE_WITHDRAWN', channel: 'LINK', status: null })
    expect(describeCommunication(withdrawal)).toBe(
      'Der Vertrag zu dem Kostenvoranschlag (Version 1) wurde vom Kunden widerrufen',
    )

    useCommunications.mockReturnValue(queryState({ data: [withdrawal] }))
    const { container } = render(<WorkshopCommunicationTimeline orderId="o1" />)
    expect(container.querySelector('li svg.lucide-ban')).toHaveClass('text-destructive')
  })

  it('describes an overrun notice with its channel', () => {
    expect(
      describeCommunication(
        entry({
          id: 'n1',
          kind: 'OVERRUN_NOTIFICATION',
          channel: 'PHONE',
          version: 1,
          occurred_at: '2026-10-13T08:00:00.000Z',
          status: null,
          decision: null,
        }),
      ),
    ).toBe('Der Kunde wurde über den Mehrbedarf gegenüber dem Kostenvoranschlag (Version 1) informiert (Telefon)')
  })

  it('describes an overrun detection without a channel, naming the version it is about', () => {
    expect(
      describeCommunication(
        entry({ id: 'd1', kind: 'OVERRUN_DETECTED', channel: null, version: 2, status: null, decision: null }),
      ),
    ).toBe('Mehrbedarf gegenüber dem Kostenvoranschlag (Version 2) festgestellt')
  })

  it('describes a phone ready notice with the user who recorded it', () => {
    const phone = { kind: 'READY_PHONE' as const, channel: 'PHONE' as const, version: null, status: null }
    expect(describeCommunication(entry({ ...phone, actor_name: 'Anna Berger' }))).toBe(
      'Kunde telefonisch informiert, dass das Auto fertig ist (von Anna Berger)',
    )
    expect(describeCommunication(entry(phone))).toBe('Kunde telefonisch informiert, dass das Auto fertig ist')
  })

  it('describes the notices about a moved appointment (AUT-2078)', () => {
    expect(
      describeCommunication(
        entry({ kind: 'RESCHEDULE_EMAIL', channel: 'EMAIL', version: null, status: 'SENT', actor_name: null }),
      ),
    ).toBe('Die Terminverschiebung wurde dem Kunden per E-Mail mitgeteilt')
    expect(
      describeCommunication(
        entry({ kind: 'RESCHEDULE_PHONE', channel: 'PHONE', version: null, status: null, actor_name: 'Anna Berger' }),
      ),
    ).toBe('Kunde über die Terminverschiebung telefonisch informiert (von Anna Berger)')
    expect(
      describeCommunication(
        entry({ kind: 'RESCHEDULE_NOT_NEEDED', channel: null, version: null, status: null, actor_name: null }),
      ),
    ).toBe('Terminverschiebung: keine Benachrichtigung nötig')
  })
})

describe('WorkshopCommunicationTimeline approval confirmation (AUT-3882)', () => {
  it('describes the confirmation mail by its delivery state', () => {
    expect(describeCommunication(entry({ kind: 'ESTIMATE_CONFIRMATION_EMAIL', status: 'SENT' }))).toBe(
      'Die Bestätigung zu dem Kostenvoranschlag (Version 1) wurde per E-Mail gesendet',
    )
    expect(describeCommunication(entry({ kind: 'ESTIMATE_CONFIRMATION_EMAIL', status: 'QUEUED' }))).toContain('wird per E-Mail versendet')
  })

  it('tells the advisor that no confirmation was written for a missing confirmed address', () => {
    useCommunications.mockReturnValue(
      queryState({ data: [entry({ kind: 'ESTIMATE_CONFIRMATION_SKIPPED', channel: null, status: null })] }),
    )
    render(<WorkshopCommunicationTimeline orderId="order-1" />)
    expect(screen.getByText(/Keine Bestätigungs-Mail zu .*: keine bestätigte E-Mail-Adresse/)).toBeInTheDocument()
    cleanup()
  })
})
