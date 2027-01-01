import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { TyreSet } from '@/api/tyre-storage'
import { createTyreSetDetailActions } from '@/features/actions/tyre-set-row-actions'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import { TyreReplacementCard } from './TyreReplacementCard'
import { tyreQuoteHref, tyreQuoteNote } from './tyre-quote-link'

registerGermanUiForTests()

const access = vi.hoisted(() => ({ role: 'ADMIN' }))
const fetchWithAuth = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(access.role as 'ADMIN') }))
vi.mock('@/api/client', async (original) => ({ ...(await original<typeof import('@/api/client')>()), fetchWithAuth }))
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))

const evaluation = (reasonCodes: string[]) => ({ status: reasonCodes.length ? 'URGENT' : 'GOOD', reasonCodes, minimumTreadMm: 1.5, dot: null })
const worn = {
  id: 'set-1', status: 'IN_STORAGE', season: 'WINTER', dimension: '205/55 R16', customerId: 'cust-1',
  customerPhone: '+43 660 1234567', latestMeasurement: null,
  recordedEvaluation: { FL: evaluation(['TREAD_BELOW_LEGAL_MINIMUM']) },
} as unknown as TyreSet

function renderCard(tyreSet: TyreSet) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TyreReplacementCard tyreSet={tyreSet} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  access.role = 'ADMIN'
  fetchWithAuth.mockReset()
  toastError.mockReset()
})

describe('TyreReplacementCard (AUT-4196)', () => {
  it('WHEN a set is worn THEN phone, quote and "Kunde informiert" are offered', () => {
    renderCard(worn)
    expect(screen.getByRole('link', { name: 'Anrufen: +43 660 1234567' })).toHaveAttribute('href', 'tel:+43 660 1234567')
    expect(screen.getByRole('link', { name: 'Angebot für neue Reifen' })).toHaveAttribute('href', tyreQuoteHref(worn))
    expect(screen.getByRole('button', { name: 'Kunde informiert' })).toBeEnabled()
    expect(screen.queryByTestId('tyre-customer-informed')).toBeNull()
  })

  it('WHEN "Kunde informiert" is pressed THEN it is saved on the set', async () => {
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => worn })
    renderCard(worn)
    fireEvent.click(screen.getByRole('button', { name: 'Kunde informiert' }))
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalledWith('/api/tyre-sets/set-1/customer-informed', { method: 'POST' }))
    expect(toastError).not.toHaveBeenCalled()
  })

  it('WHEN saving fails THEN an error is shown', async () => {
    fetchWithAuth.mockRejectedValue(new Error('offline'))
    renderCard(worn)
    fireEvent.click(screen.getByRole('button', { name: 'Kunde informiert' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Speichern fehlgeschlagen'))
  })

  it('WHEN the customer was informed THEN the date is shown', () => {
    renderCard({ ...worn, customerInformedAt: '2026-03-05T09:00:00.000Z' })
    expect(screen.getByTestId('tyre-customer-informed')).toHaveTextContent(/Kunde informiert am 0?5\.0?3\.2026/)
  })

  it('WHEN there is no phone number THEN no call button is offered', () => {
    renderCard({ ...worn, customerPhone: null } as unknown as TyreSet)
    expect(screen.queryByRole('link', { name: /Anrufen/ })).toBeNull()
  })

  it('WHEN the customer has a further number THEN it is one click away as a call link (AUT-4905)', () => {
    renderCard({ ...worn, customerFurtherPhones: [{ phone: '0316 555123', kind: 'WORK', note: null }] })
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))
    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('WHEN a technician looks at the set THEN quote and "Kunde informiert" are absent', () => {
    access.role = 'TECH'
    renderCard(worn)
    expect(screen.queryByRole('link', { name: 'Angebot für neue Reifen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Kunde informiert' })).toBeNull()
  })

  it.each([
    ['healthy', { ...worn, recordedEvaluation: { FL: evaluation([]) } }],
    ['disposed', { ...worn, status: 'DISPOSED' }],
  ])('WHEN the set is %s THEN nothing is shown', (_name, tyreSet) => {
    renderCard(tyreSet as unknown as TyreSet)
    expect(screen.queryByTestId('tyre-outbound-warning')).toBeNull()
  })
})

describe('quote action of the set page, as published to Cmd+K (AUT-4196)', () => {
  const quote = createTyreSetDetailActions(((key: string) => key) as never).find((action) => action.id === 'tyreSet.newTyreQuote')!

  it('opens the same prefilled quote as the button', () => {
    const navigate = vi.fn()
    quote.run(worn, { navigate } as never)
    expect(navigate).toHaveBeenCalledWith(tyreQuoteHref(worn))
    renderCard(worn)
    expect(screen.getByRole('link', { name: 'Angebot für neue Reifen' })).toHaveAttribute('data-action-id', quote.id)
  })

  it('is offered to the desk for a worn set with a customer only', () => {
    expect(quote.isAllowed(accessForRole('ADMIN'))).toBe(true)
    expect(quote.isAllowed(accessForRole('TECH'))).toBe(false)
    expect(quote.isEnabled(worn)).toBe(true)
    expect(quote.isEnabled({ ...worn, customerId: null } as unknown as TyreSet)).toBe(false)
    expect(quote.isEnabled({ ...worn, status: 'DISPOSED' })).toBe(false)
    expect(quote.isEnabled({ ...worn, recordedEvaluation: { FL: evaluation([]) } } as unknown as TyreSet)).toBe(false)
  })
})

describe('tyre quote link (AUT-4196)', () => {
  const t = ((key: string, options?: Record<string, string>) => [key, options?.season, options?.size].filter(Boolean).join('|')) as never
  const params = (href: string) => new URLSearchParams(href.split('?')[1])

  it('carries customer, season and size into the quote note', () => {
    const href = params(tyreQuoteHref(worn))
    expect(href.get('quote')).toBe('1')
    expect(href.get('customerId')).toBe('cust-1')
    expect(tyreQuoteNote(href, t)).toBe('tyreQuote.noteWithSize|tyreQuote.season.WINTER|205/55 R16')
  })

  it('writes the season alone when no size is known, and nothing without a tyre set', () => {
    const href = params(tyreQuoteHref({ ...worn, dimension: null }))
    expect(tyreQuoteNote(href, t)).toBe('tyreQuote.note|tyreQuote.season.WINTER')
    expect(tyreQuoteNote(new URLSearchParams('quote=1'), t)).toBe('')
  })
})
