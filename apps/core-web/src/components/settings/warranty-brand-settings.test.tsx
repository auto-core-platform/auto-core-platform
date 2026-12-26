import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deSettings from '../../../../../locales/de/settings.json'
import { WarrantyBrandSettings } from './warranty-brand-settings'
import { configFromDraft, draftFromConfig, moveField } from './warranty-setting-draft'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const W = deSettings.finance.warranty

const setting = {
  brandId: 7,
  brandName: 'Alpha',
  config: {
    fields: [
      { key: 'vin' as const, required: true },
      { key: 'faultCode' as const, required: true, codes: ['F100'] },
    ],
    shares: { parts: 50 },
    maxAmounts: {},
  },
}

function renderSettings(rows: unknown[], status = 200) {
  vi.mocked(fetchWithAuth).mockImplementation(async (_input, init) =>
    init?.method
      ? new Response(JSON.stringify(setting))
      : new Response(JSON.stringify({ data: rows }), { status }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <WarrantyBrandSettings canEdit />
    </QueryClientProvider>,
  )
}

describe('warranty settings per brand (AUT-4583)', () => {
  beforeEach(() => vi.mocked(fetchWithAuth).mockReset())

  it('says when no brand is set up, and when loading fails', async () => {
    renderSettings([])
    expect(await screen.findByText(W.empty)).toBeInTheDocument()
  })

  it('shows the load error', async () => {
    renderSettings([], 500)
    expect(await screen.findByRole('alert')).toHaveTextContent(W.loadFailed)
  })

  it('saves the fields in the order set in the dialog', async () => {
    renderSettings([setting])
    fireEvent.click(await screen.findByRole('button', { name: W.edit.replace('{{name}}', 'Alpha') }))
    const dialog = await screen.findByRole('dialog', { name: 'Alpha' })

    fireEvent.click(within(dialog).getByRole('button', { name: W.up.replace('{{name}}', 'Fehlercode') }))
    fireEvent.click(within(dialog).getByRole('button', { name: W.save }))

    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.some((call) => call[1]?.method === 'PUT')).toBe(true))
    const put = vi.mocked(fetchWithAuth).mock.calls.find((call) => call[1]?.method === 'PUT')
    expect(put?.[0]).toBe('/api/workshop/warranty-settings/7')
    expect(JSON.parse(String(put?.[1]?.body)).fields.map((field: { key: string }) => field.key)).toEqual([
      'faultCode',
      'vin',
    ])
  })

  it('saves "one invoice per claim" for a brand (AUT-4656)', async () => {
    renderSettings([setting])
    fireEvent.click(await screen.findByRole('button', { name: W.edit.replace('{{name}}', 'Alpha') }))
    const dialog = await screen.findByRole('dialog', { name: 'Alpha' })
    const box = within(dialog).getByRole('checkbox', { name: W.invoicePerClaim })
    expect(box).not.toBeChecked()

    fireEvent.click(box)
    fireEvent.click(within(dialog).getByRole('button', { name: W.save }))

    await waitFor(() => expect(vi.mocked(fetchWithAuth).mock.calls.some((call) => call[1]?.method === 'PUT')).toBe(true))
    const put = vi.mocked(fetchWithAuth).mock.calls.find((call) => call[1]?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body)).invoicePerClaim).toBe(true)
  })

  it('says why saving is not possible', async () => {
    renderSettings([])
    fireEvent.click(await screen.findByRole('button', { name: W.add }))
    const dialog = await screen.findByRole('dialog', { name: W.add })

    expect(within(dialog).getByRole('button', { name: W.save })).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(W.problem.brand)
  })
})

describe('warranty setting draft', () => {
  it('keeps a stored setting as it is', () => {
    expect(configFromDraft(draftFromConfig(setting.config))).toEqual({ config: setting.config })
  })

  it.each([
    ['fields', { fields: [] }],
    ['amounts', { shares: { parts: '101', labour: '', external: '' } }],
    ['amounts', { maxAmounts: { parts: 'abc', labour: '', external: '' } }],
  ])('refuses %s that cannot be saved', (problem, patch) => {
    expect(configFromDraft({ ...draftFromConfig(setting.config), ...patch })).toEqual({ problem })
  })

  it('needs the answer columns complete or empty', () => {
    const draft = draftFromConfig(setting.config)
    const answer = { ...draft.answer, numberColumn: 'Nr' }
    expect(configFromDraft({ ...draft, answer })).toEqual({ problem: 'answer' })
    expect(
      configFromDraft({
        ...draft,
        answer: { ...answer, statusColumn: 'Status', approvedValues: 'ok, ja', rejectedValues: 'nein' },
      }),
    ).toMatchObject({ config: { answer: { approvedValues: ['ok', 'ja'] } } })
  })

  it('does not move a field past either end', () => {
    const { fields } = draftFromConfig(setting.config)
    expect(moveField(fields, 0, -1)).toBe(fields)
    expect(moveField(fields, 1, 1)).toBe(fields)
  })
})
