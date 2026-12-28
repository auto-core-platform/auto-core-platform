import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { VendorOrderingCard } from './VendorOrderingCard'
import { VendorSaveBar } from './VendorSaveBar'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const labels = deFinance.vendors.detail.ordering
const vendor = { id: 'vendor-1', name: 'Parts vendor' } as Vendor

function json(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

function renderCard(overrides: Partial<Vendor> = {}, canEdit = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <VendorSaveBar>
        <VendorOrderingCard vendor={{ ...vendor, ...overrides }} canEdit={canEdit} />
      </VendorSaveBar>
    </QueryClientProvider>,
  )
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

const saveName = { name: deFinance.vendors.detail.saveBar.save }
const save = () => fireEvent.click(screen.getByRole('button', saveName))
const sentBody = () => JSON.parse(String(vi.mocked(fetchWithAuth).mock.calls[0][1]?.body))

beforeEach(async () => {
  await i18n.changeLanguage('de')
  vi.mocked(fetchWithAuth).mockResolvedValue(json(200, vendor))
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('VendorOrderingCard (AUT-3723)', () => {
  it('WHEN lead time, cut-off, link and a return address are saved THEN the PUT carries them', async () => {
    renderCard()
    fill(labels.leadDays, '2')
    fill(labels.cutoff, '1430')
    fill(labels.portalUrl, ' https://portal.example ')
    fireEvent.click(screen.getByRole('button', { name: labels.add.RETURN }))
    fill(labels.parts.street, 'Dock 3')
    fill(labels.parts.country, 'at')
    save()

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(labels.saved))
    expect(sentBody()).toMatchObject({
      deliveryLeadDays: 2,
      orderCutoffTime: '14:30',
      orderPortalUrl: 'https://portal.example',
      extraAddresses: [{ kind: 'RETURN', street: 'Dock 3', country: 'AT', label: null }],
      expected: { deliveryLeadDays: null, orderCutoffTime: '', orderPortalUrl: '', extraAddresses: [] },
    })
  })

  it('WHEN nothing is stored THEN every field is empty, there is no save bar and Enter sends nothing', async () => {
    renderCard()
    expect(screen.getByLabelText(labels.leadDays)).toHaveValue('')
    expect(screen.getByText(labels.noAddresses)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: labels.openPortal })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', saveName)).not.toBeInTheDocument()
    fireEvent.submit(screen.getByTestId('vendor-ordering-form'))

    await waitFor(() => expect(toast.info).toHaveBeenCalled())
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it.each([
    [labels.leadDays, '31', labels.errors.leadDays],
    [labels.portalUrl, 'portal.example', labels.errors.portalUrl],
    [labels.leadDays, 'abc', labels.errors.leadDays],
  ])('WHEN %s is %s THEN an error is shown and nothing is sent', (label, value, error) => {
    renderCard()
    fill(label, value)
    save()

    expect(screen.getByRole('alert')).toHaveTextContent(error)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('WHEN the cut-off is no time THEN the field is marked and nothing is sent', () => {
    renderCard()
    fill(labels.cutoff, '25')
    save()

    expect(screen.getByLabelText(labels.cutoff)).toHaveAttribute('aria-invalid', 'true')
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('WHEN an address is removed and saved THEN the list is sent without it', async () => {
    renderCard({ extra_addresses: [{ kind: 'PICKUP', street: 'Yard 2' }] })
    fireEvent.click(screen.getByRole('button', { name: `${labels.kinds.PICKUP} 1 entfernen` }))
    save()

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(sentBody().extraAddresses).toEqual([])
  })

  it('WHEN a portal link is stored THEN it opens in a new tab', () => {
    renderCard({ order_portal_url: 'https://portal.example' })

    const link = screen.getByRole('link', { name: labels.openPortal })
    expect(link).toHaveAttribute('href', 'https://portal.example')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('WHEN the server refuses the save THEN the input stays and an error is shown', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(json(500, {}))
    renderCard()
    fill(labels.leadDays, '3')
    save()

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByLabelText(labels.leadDays)).toHaveValue('3')
  })

  it('WHEN the user may not edit THEN there is no save and no address button', () => {
    renderCard({ extra_addresses: [{ kind: 'RETURN', street: 'Dock 3' }] }, false)

    expect(screen.getByLabelText(labels.leadDays)).toHaveAttribute('readonly')
    expect(screen.getByLabelText(labels.parts.street)).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', saveName)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: labels.add.RETURN })).not.toBeInTheDocument()
  })

  it('WHEN the language is English THEN the card is English', async () => {
    await act(() => i18n.changeLanguage('en'))
    await ensureNamespaceLoaded('finance')
    renderCard()

    expect(screen.getByText(enFinance.vendors.detail.ordering.title)).toBeInTheDocument()
    expect(screen.getByLabelText(enFinance.vendors.detail.ordering.leadDays)).toBeInTheDocument()
  })
})
