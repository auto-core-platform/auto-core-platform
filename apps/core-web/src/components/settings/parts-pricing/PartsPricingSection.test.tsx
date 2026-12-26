import deSettings from '../../../../../../locales/de/settings.json'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { PartsPricingSection } from './PartsPricingSection'

const access = vi.hoisted(() => ({ canEdit: true }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => access.canEdit }))
vi.mock('@/api/brands', () => ({ useBrands: () => ({ data: [] }) }))

const texts = deSettings.partsPricing

const group = {
  id: 'group-1',
  code: 'WERK',
  name: 'Werkstattkunden',
  is_active: true,
  is_default: false,
  customer_count: 3,
  overlaps: [],
  rules: [{ id: 'rule-1', sequence: 10, name: 'Alle Teile', basis: 'SALES_PRICE', discount_percent: 10 }],
}

const preview = {
  applied: false,
  counts: { part_groups: 1, price_lists: 0, list_prices: 0, groups: 1, rules: 2, parts: 0, customers: 4 },
  errors: [],
  expired_rules: [],
  overlaps: [],
  customers_per_group: [],
}

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response

function serve(routes: Record<string, unknown>) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) => json(routes[String(url)] ?? []))
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <PartsPricingSection />
    </QueryClientProvider>,
  )
}

describe('PartsPricingSection', () => {
  beforeEach(() => {
    access.canEdit = true
    vi.mocked(fetchWithAuth).mockReset()
  })
  afterEach(cleanup)

  it('says that there is no group yet', async () => {
    serve({})
    renderSection()

    expect(await screen.findByText(texts.empty)).toBeInTheDocument()
  })

  it('says that the groups could not be loaded', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as Response)
    renderSection()

    expect(await screen.findByRole('alert')).toHaveTextContent(texts.loadFailed)
  })

  it('offers no editing and no import without the right', async () => {
    access.canEdit = false
    serve({ '/api/parts-price-groups': [group] })
    renderSection()

    expect(await screen.findByTestId('parts-price-group-row')).toHaveTextContent('WERK · Werkstattkunden')
    expect(screen.queryByRole('button', { name: texts.group.add })).not.toBeInTheDocument()
    expect(screen.queryByTestId('parts-price-import')).not.toBeInTheDocument()
  })

  it('saves a group with its rules in the shown order', async () => {
    serve({ '/api/parts-price-groups': [group], '/api/parts-price-groups/group-1': group })
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Preisgruppe WERK bearbeiten' }))

    fireEvent.click(screen.getByRole('button', { name: texts.group.addRule }))
    expect(screen.getByRole('button', { name: texts.save })).toBeDisabled()
    expect(screen.getByRole('dialog')).toHaveTextContent(texts.group.ruleIncomplete)

    fireEvent.change(screen.getAllByLabelText(texts.rule.name)[1], { target: { value: 'Marke zuerst' } })
    fireEvent.click(screen.getByRole('button', { name: 'Regel 2 nach oben' }))
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/parts-price-groups/group-1',
        expect.objectContaining({ method: 'PATCH' }),
      ),
    )
    const [, init] = vi.mocked(fetchWithAuth).mock.calls.find(([, options]) => options?.method === 'PATCH') ?? []
    const rules = (JSON.parse(String(init?.body)) as { rules: { name: string; sequence: number }[] }).rules
    expect(rules.map((rule) => [rule.sequence, rule.name])).toEqual([
      [10, 'Marke zuerst'],
      [20, 'Alle Teile'],
    ])
  })

  it('imports only after a preview without errors', async () => {
    serve({ '/api/parts-price-import?apply=false': preview, '/api/parts-price-import?apply=true': { ...preview, applied: true } })
    renderSection()
    const apply = screen.getByRole('button', { name: texts.import.apply })
    expect(apply).toBeDisabled()

    fireEvent.change(screen.getByLabelText('parts_price_groups.csv'), {
      target: { files: [new File(['external_id,code,name'], 'groups.csv', { type: 'text/csv' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: texts.import.preview }))
    expect(await screen.findByTestId('parts-price-import-result')).toHaveTextContent(texts.import.previewDone)

    fireEvent.click(apply)
    await waitFor(() => expect(screen.getByTestId('parts-price-import-result')).toHaveTextContent(texts.import.applied))
  })

  it('lists the failed rows of a preview and keeps the import locked', async () => {
    const failed = { ...preview, errors: [{ file: 'customers', row: 3, reason: 'UNKNOWN_CUSTOMER', value: 'K-9' }] }
    serve({ '/api/parts-price-import?apply=false': failed })
    renderSection()

    fireEvent.change(screen.getByLabelText('customers.csv'), {
      target: { files: [new File(['external_id'], 'customers.csv', { type: 'text/csv' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: texts.import.preview }))

    expect(await screen.findByText('customers.csv Zeile 3: Kunde unbekannt K-9')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: texts.import.apply })).toBeDisabled()
  })
})
