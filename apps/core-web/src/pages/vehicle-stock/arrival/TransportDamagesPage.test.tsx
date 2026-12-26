import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import deCommon from '../../../../../../locales/de/common.json'
import deVehicleStock from '../../../../../../locales/de/vehicleStock.json'
import TransportDamagesPage from './TransportDamagesPage'
import { buildClaimUpdate, claimFormOf, parseAmount } from './claim-form'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ claims: { role: 'ADMIN' } }) }))

const de = deVehicleStock.arrival
const fetchMock = vi.mocked(fetchWithAuth)
const claim = {
  id: 'claim-1',
  against: 'CARRIER' as const,
  status: 'OPEN' as const,
  vendor_id: 'vendor-1',
  vendor: { id: 'vendor-1', name: 'Spedition Huber', claim_follow_up_days: 5 },
  reported_on: '2026-03-02T00:00:00.000Z',
  claim_number: 'TS-7',
  expected_amount: '600',
  refund_amount: null,
  refund_ledger_entry_id: null,
  follow_up_on: '2026-03-07T00:00:00.000Z',
  repair_cost: '600.00',
  difference: null,
  check: {
    id: 'check-1',
    missing_items: [],
    damages: [{ id: 'damage-1', place: 'Tür links', has_photo: true }],
    vehicle: { id: 'veh-1', vin: 'WAUZZZ8K9BA000001', make: 'Audi', model: 'A4', plate: null },
  },
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let claims: unknown[]
const posted: { url: string; body: unknown }[] = []

function renderIt(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  claims = [claim]
  posted.length = 0
  fetchMock.mockImplementation(async (url, init) => {
    const target = String(url)
    if (init?.method) {
      posted.push({ url: target, body: JSON.parse(String(init.body)) })
      return json(claim, 201)
    }
    if (target.includes('/photo')) return json({ photo_data_url: 'data:image/jpeg;base64,AAAA' })
    if (target.includes('/claims')) {
      const page = Number(new URL(target, 'http://test').searchParams.get('page'))
      return json({
        data: claims.slice(page - 1, page),
        meta: { total: claims.length, page, limit: 1, pageCount: claims.length },
      })
    }
    return json({ data: [{ id: 'vendor-2', name: 'Cargo Nord', claim_follow_up_days: 14 }], meta: {} })
  })
})

afterEach(cleanup)

describe('TransportDamagesPage', () => {
  it('lists an open claim with its carrier and records a refund', async () => {
    renderIt(<TransportDamagesPage />)
    expect(await screen.findByText(`${de.claims.against.CARRIER} · Spedition Huber`)).toBeTruthy()
    expect(screen.getByText('Tür links')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: de.claims.refund }))
    expect(screen.getByTestId('disabled-reason').textContent).toBe(de.claims.refundBlocked)
    fireEvent.change(screen.getByLabelText(de.claims.amount), { target: { value: '550,00' } })
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].url).toContain('/claims/claim-1/refund')
    expect(posted[0].body).toMatchObject({ amount: 550 })
  })

  it('loads a photo only on demand and the next page of claims on request', async () => {
    claims = [claim, { ...claim, id: 'claim-2', claim_number: 'TS-8' }]
    renderIt(<TransportDamagesPage />)
    await screen.findByText('TS-7')
    expect(screen.queryByRole('img')).toBeNull()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/photo'))).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: de.showPhoto }))
    expect((await screen.findByRole('img', { name: de.photo })).getAttribute('src')).toContain('data:image/jpeg')

    fireEvent.click(screen.getByRole('button', { name: de.claims.loadMore }))
    expect(await screen.findByText('TS-8')).toBeTruthy()
    expect(screen.queryByRole('button', { name: de.claims.loadMore })).toBeNull()
  })

  it('shows the days of the newly chosen carrier and leaves the date to the server', async () => {
    renderIt(<TransportDamagesPage />)
    fireEvent.click(await screen.findByRole('button', { name: de.claims.edit }))
    await screen.findByRole('option', { name: 'Cargo Nord' })
    fireEvent.change(screen.getByLabelText(de.carrier), { target: { value: 'vendor-2' } })
    expect((screen.getByLabelText(de.claims.days) as HTMLInputElement).value).toBe('14')
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].body).toMatchObject({ vendor_id: 'vendor-2' })
    expect(posted[0].body).not.toHaveProperty('follow_up_on')
    expect(posted[0].body).not.toHaveProperty('carrier_follow_up_days')
  })

  it('blocks saving an amount it cannot read instead of deleting the stored one', async () => {
    renderIt(<TransportDamagesPage />)
    fireEvent.click(await screen.findByRole('button', { name: de.claims.edit }))
    fireEvent.change(screen.getByLabelText(de.claims.expected), { target: { value: 'sechshundert' } })

    expect(screen.getByRole('alert').textContent).toBe(de.claims.amountInvalid)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(de.claims.checkInputs)
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))
    expect(posted).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(de.claims.expected), { target: { value: '1.200,00' } })
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.save }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].body).toMatchObject({ expected_amount: 1200 })
  })

  it('says when there is no open transport damage', async () => {
    claims = []
    renderIt(<TransportDamagesPage />)
    expect((await screen.findByText(de.claims.empty)).textContent).toBe(de.claims.empty)
  })

  it('says when the list cannot be loaded', async () => {
    fetchMock.mockResolvedValue(json({ message: 'no' }, 500))
    renderIt(<TransportDamagesPage />)
    expect((await screen.findByRole('alert')).textContent).toBe(de.loadFailed)
  })
})

describe('claim form', () => {
  it('reads an amount with comma or point and nothing else', () => {
    expect(parseAmount('550,50')).toBe(550.5)
    expect(parseAmount('550.5')).toBe(550.5)
    expect(parseAmount('-1')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
  })

  it('reads thousands separators and a euro sign, and rejects the rest', () => {
    expect(parseAmount('1.200,00')).toBe(1200)
    expect(parseAmount('1,200.00')).toBe(1200)
    expect(parseAmount('600 €')).toBe(600)
    expect(parseAmount('1.200')).toBe(1200)
    expect(parseAmount('1.20,00')).toBeNull()
  })

  it('sends the follow-up date and carrier days only when they changed', () => {
    const form = claimFormOf(claim)
    expect(buildClaimUpdate(claim, form)).not.toHaveProperty('follow_up_on')
    expect(buildClaimUpdate(claim, form)).not.toHaveProperty('carrier_follow_up_days')
    expect(buildClaimUpdate(claim, { ...form, days: '10' })).toMatchObject({ carrier_follow_up_days: 10 })
  })
})
