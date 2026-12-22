import deCommon from '../../../../../locales/de/common.json'
import deSettings from '../../../../../locales/de/settings.json'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toast } from 'sonner'

import type { MarginRule } from '@/api/types'
import * as marginRulesApi from '@/api/margin-rules'
import * as brandsApi from '@/api/brands'
import * as financeApi from '@/api/useFinance'
import { MarginRulesTab } from './MarginRulesTab'

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/api/margin-rules', () => ({
  useMarginRules: vi.fn(),
  usePriceJumpThreshold: vi.fn(),
  useCreateMarginRule: vi.fn(),
  useUpdateMarginRule: vi.fn(),
  useDeleteMarginRule: vi.fn(),
  useUpdatePriceJumpThreshold: vi.fn(),
  usePreviewMarginRule: vi.fn(),
}))

vi.mock('@/api/brands', () => ({
  useBrands: vi.fn(),
}))

vi.mock('@/api/useFinance', () => ({
  useRevenueGroups: vi.fn(),
}))

const mockRules: MarginRule[] = [
  {
    id: 'rule-1',
    tenant_id: 'tenant-1',
    name: 'Bosch Verschleißteile',
    priority: 10,
    brand_id: 1,
    brand: { id: 1, name: 'Bosch' },
    revenue_group_id: 2,
    revenue_group: { id: 2, name: 'Verschleißteile' },
    cost_min: 10,
    cost_max: 100,
    markup_percent: 35,
    use_supplier_rrp: true,
    rounding: 'ROUND_90',
    is_active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
]

const mockRule2: MarginRule = {
  id: 'rule-2',
  tenant_id: 'tenant-1',
  name: 'Brembo Bremsen',
  priority: 20,
  brand_id: 1,
  brand: { id: 1, name: 'Brembo' },
  revenue_group_id: 2,
  revenue_group: { id: 2, name: 'Verschleißteile' },
  cost_min: 50,
  cost_max: 200,
  markup_percent: 45,
  use_supplier_rrp: false,
  rounding: 'NONE',
  is_active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MarginRulesTab />
    </QueryClientProvider>,
  )
}

describe('MarginRulesTab', () => {
  const createMutation = { mutateAsync: vi.fn(), isPending: false }
  const updateMutation = { mutateAsync: vi.fn(), isPending: false }
  const deleteMutation = { mutateAsync: vi.fn(), isPending: false }
  const thresholdMutation = { mutateAsync: vi.fn(), isPending: false }

  beforeEach(() => {
    vi.clearAllMocks()
    window.innerWidth = 1440
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({
      data: mockRules,
      isLoading: false,
    })
    ;(marginRulesApi.usePriceJumpThreshold as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { price_jump_threshold_percent: 20 },
      isLoading: false,
    })
    ;(marginRulesApi.useCreateMarginRule as ReturnType<typeof vi.fn>).mockReturnValue(
      createMutation,
    )
    ;(marginRulesApi.useUpdateMarginRule as ReturnType<typeof vi.fn>).mockReturnValue(
      updateMutation,
    )
    ;(marginRulesApi.useDeleteMarginRule as ReturnType<typeof vi.fn>).mockReturnValue(
      deleteMutation,
    )
    ;(marginRulesApi.useUpdatePriceJumpThreshold as ReturnType<typeof vi.fn>).mockReturnValue(
      thresholdMutation,
    )
    ;(marginRulesApi.usePreviewMarginRule as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      data: undefined,
    })
    ;(brandsApi.useBrands as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [{ id: 1, name: 'Bosch' }],
      isLoading: false,
    })
    ;(financeApi.useRevenueGroups as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [{ id: 2, name: 'Verschleißteile', is_active: true }],
      isLoading: false,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders rule list table with German headers, no own title and the create action', () => {
    renderTab()

    expect(screen.queryByText('Margenregeln')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.marginRules.createButton })).toBeInTheDocument()
    expect(screen.getByText('Bosch Verschleißteile')).toBeInTheDocument()
    const table = within(screen.getByRole('table'))
    expect(table.getByText('Bosch')).toBeInTheDocument()
    expect(table.getByText('Verschleißteile')).toBeInTheDocument()
    expect(screen.getByText('35 %')).toBeInTheDocument()
    expect(screen.getByText('Auf .90')).toBeInTheDocument()
  })

  it('AUT-2599: empty state is one short line with a create button instead of an instruction sentence', () => {
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({ data: [], isLoading: false })
    renderTab()

    expect(screen.getByText(deSettings.marginRules.empty)).toBeInTheDocument()
    expect(screen.queryByText(/Erstellen Sie eine neue Regel/)).not.toBeInTheDocument()
    const createButtons = screen.getAllByRole('button', { name: deSettings.marginRules.createButton })
    expect(createButtons).toHaveLength(2)
    fireEvent.click(createButtons[1])
    expect(screen.getByText(deSettings.marginRules.dialog.createTitle)).toBeInTheDocument()
  })

  it('renders and updates price jump threshold card', async () => {
    thresholdMutation.mutateAsync.mockResolvedValue({ price_jump_threshold_percent: 25 })
    renderTab()

    const input = screen.getByLabelText(deSettings.marginRules.priceJump.label)
    expect(input).toHaveValue(20)

    fireEvent.change(input, { target: { value: '25' } })
    const saveBtn = screen.getByRole('button', { name: /Schwellenwert speichern/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(thresholdMutation.mutateAsync).toHaveBeenCalledWith({
        threshold_percent: 25,
      })
    })
  })

  it('opens add rule dialog and creates a new rule', async () => {
    createMutation.mutateAsync.mockResolvedValue({})
    renderTab()

    const addBtn = screen.getByRole('button', { name: /Margenregel/i })
    fireEvent.click(addBtn)

    expect(screen.getByText('Neue Margenregel anlegen')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), {
      target: { value: 'Neue Testregel' },
    })
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), {
      target: { value: '40' },
    })

    const submitBtn = screen.getByRole('button', { name: /Regel erstellen/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(createMutation.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Neue Testregel',
          markup_percent: 40,
        }),
      )
    })
  })

  it('opens edit dialog and saves modified rule', async () => {
    updateMutation.mutateAsync.mockResolvedValue({})
    renderTab()

    const editBtn = screen.getByRole('button', { name: /Bearbeiten/i })
    fireEvent.click(editBtn)

    expect(screen.getByText('Margenregel bearbeiten')).toBeInTheDocument()

    const nameInput = screen.getByLabelText(/^Bezeichnung/i)
    expect(nameInput).toHaveValue('Bosch Verschleißteile')

    fireEvent.change(nameInput, { target: { value: 'Bosch Verschleißteile V2' } })

    const saveBtn = screen.getByRole('button', { name: /Änderungen speichern/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(updateMutation.mutateAsync).toHaveBeenCalledWith({
        id: 'rule-1',
        data: expect.objectContaining({
          name: 'Bosch Verschleißteile V2',
        }),
      })
    })
  })

  it('AUT-3494: opens stored cost bounds formatted and saves them unchanged', async () => {
    updateMutation.mutateAsync.mockResolvedValue({})
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [{ ...mockRules[0], cost_min: '10.00', cost_max: '1200.00' }],
      isLoading: false,
    })
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Bearbeiten/i }))
    expect(screen.getByLabelText(/Von \(€\)/i)).toHaveValue('10,00')
    expect(screen.getByLabelText(/Bis unter/i)).toHaveValue('1.200,00')
    fireEvent.click(screen.getByRole('button', { name: /Änderungen speichern/i }))
    await waitFor(() =>
      expect(updateMutation.mutateAsync).toHaveBeenCalledWith({
        id: 'rule-1',
        data: expect.objectContaining({ cost_min: 10, cost_max: 1200 }),
      }),
    )
  })

  it('opens delete confirmation and deletes rule', async () => {
    deleteMutation.mutateAsync.mockResolvedValue({ success: true })
    renderTab()

    const deleteBtn = screen.getByRole('button', { name: /Löschen/i })
    fireEvent.click(deleteBtn)

    expect(screen.getByText(/Margenregel wirklich löschen/i)).toBeInTheDocument()

    const confirmBtn = screen.getByRole('button', { name: /Löschen bestätigen/i })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(deleteMutation.mutateAsync).toHaveBeenCalledWith('rule-1')
    })
  })

  it('toggles priority sorting when clicking Prio header', () => {
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [mockRules[0], mockRule2],
      isLoading: false,
    })

    renderTab()

    const rowsBefore = screen.getAllByRole('row').slice(1)
    expect(rowsBefore[0]).toHaveTextContent('Bosch Verschleißteile')
    expect(rowsBefore[1]).toHaveTextContent('Brembo Bremsen')

    const prioBtn = screen.getByRole('button', { name: /Priorität sortieren/i })
    fireEvent.click(prioBtn)

    const rowsAfterDesc = screen.getAllByRole('row').slice(1)
    expect(rowsAfterDesc[0]).toHaveTextContent('Brembo Bremsen')
    expect(rowsAfterDesc[1]).toHaveTextContent('Bosch Verschleißteile')

    fireEvent.click(prioBtn)

    const rowsAfterAsc = screen.getAllByRole('row').slice(1)
    expect(rowsAfterAsc[0]).toHaveTextContent('Bosch Verschleißteile')
    expect(rowsAfterAsc[1]).toHaveTextContent('Brembo Bremsen')
  })

  it('rejects a taken priority on submit and offers the next free one by default', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Margenregel/i }))
    expect(screen.getByRole('textbox', { name: /^Priorität/i })).toHaveValue('20')

    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), { target: { value: 'Gleiche Prio' } })
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), { target: { value: '20' } })
    fireEvent.change(screen.getByRole('textbox', { name: /^Priorität/i }), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /Regel erstellen/i }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Priorität 10 ist schon vergeben. Bitte eine freie Priorität wählen.',
    )
    // Leaving the field is no edit: the taken priority stays flagged (AUT-3494).
    fireEvent.blur(screen.getByRole('textbox', { name: /^Priorität/i }))
    expect(screen.getByRole('alert')).toHaveTextContent('Priorität 10 ist schon vergeben.')
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })

  it('saves a legacy duplicate-priority rule when its priority is unchanged', async () => {
    updateMutation.mutateAsync.mockResolvedValue({})
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [mockRules[0], { ...mockRule2, id: 'rule-dup', priority: 10 }],
      isLoading: false,
    })
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Bosch Verschleißteile.*bearbeiten|bearbeiten.*Bosch Verschleißteile/i }))
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: /Änderungen speichern/i }))
    await waitFor(() => expect(updateMutation.mutateAsync).toHaveBeenCalled())
    expect(screen.queryByText(/schon vergeben/)).not.toBeInTheDocument()
  })

  function openNewRule() {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Margenregel/i }))
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), { target: { value: 'Standard' } })
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), { target: { value: '12.5' } })
  }
  const submitRule = () => fireEvent.click(screen.getByRole('button', { name: /Regel erstellen/i }))

  it.each([
    ['1.200', 1200, '1.200,00'],
    ['1200', 1200, '1.200,00'],
    ['1.200,50', 1200.5, '1.200,50'],
    ['12,35', 12.35, '12,35'],
  ])('AUT-3494: cost "%s" is sent as %s and shown as %s', async (typed, sent, shown) => {
    createMutation.mutateAsync.mockResolvedValue({})
    openNewRule()
    const max = screen.getByLabelText(/Bis unter/i)
    fireEvent.change(max, { target: { value: typed } })
    fireEvent.blur(max)
    expect(max).toHaveValue(shown)
    submitRule()
    await waitFor(() =>
      expect(createMutation.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ cost_max: sent, cost_min: null })),
    )
  })

  it('AUT-3494: priority "1.200" is sent as 1200', async () => {
    createMutation.mutateAsync.mockResolvedValue({})
    openNewRule()
    fireEvent.change(screen.getByRole('textbox', { name: /^Priorität/i }), { target: { value: '1.200' } })
    submitRule()
    await waitFor(() =>
      expect(createMutation.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ priority: 1200 })),
    )
  })

  it.each([
    [/^Bis unter/i, '12,345', deCommon.inputErrors.amount],
    [/^Priorität/i, '1,5', deCommon.inputErrors.integer],
  ])('AUT-3494: unreadable text in %s is flagged and nothing is sent', (label, typed, message) => {
    openNewRule()
    fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: typed } })
    submitRule()
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('textbox', { name: label })).toHaveAttribute('aria-invalid', 'true')
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })

  it.each([['100', '100'], ['100', '50']])('rejects cost range %s to below %s', (min, max) => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Margenregel/i }))
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), { target: { value: 'X' } })
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), { target: { value: '20' } })
    fireEvent.change(screen.getByLabelText(/Von \(€\)/i), { target: { value: min } })
    fireEvent.change(screen.getByLabelText(/Bis unter/i), { target: { value: max } })
    fireEvent.click(screen.getByRole('button', { name: /Regel erstellen/i }))
    expect(toast.error).toHaveBeenCalledWith('Der Mindest-Einkaufspreis muss kleiner sein als „Bis unter“')
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })

  it('marks covered rules and shared priorities in the list and labels the range as half-open', () => {
    ;(marginRulesApi.useMarginRules as ReturnType<typeof vi.fn>).mockReturnValue({
      data: [
        { ...mockRules[0], id: 'a', name: 'Kleinteile', priority: 10, cost_min: 0, cost_max: 10 },
        { ...mockRules[0], id: 'b', name: 'Gleiche Prio', priority: 10, cost_min: null, cost_max: null },
        { ...mockRule2, id: 'c', name: 'Ohne Aufschlag', priority: 5, brand_id: null, revenue_group_id: null, cost_min: null, cost_max: null },
      ],
      isLoading: false,
    })
    renderTab()

    expect(screen.getAllByTestId('margin-rule-shadowed')).toHaveLength(2)
    expect(screen.getAllByText('Überdeckt von „Ohne Aufschlag“')).toHaveLength(2)
    expect(screen.getAllByTestId('margin-rule-shared-priority')).toHaveLength(2)
    expect(screen.getByText(/€\s?0,00 bis unter €\s?10,00|0,00\s?€ bis unter 10,00\s?€/)).toBeInTheDocument()
  })

  it('shows error when cost_min > cost_max on submit', async () => {
    renderTab()

    const addBtn = screen.getByRole('button', { name: /Margenregel/i })
    fireEvent.click(addBtn)

    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), {
      target: { value: 'Ungültige Regel' },
    })
    fireEvent.change(screen.getByLabelText(/Von \(€\)/i), {
      target: { value: '100' },
    })
    fireEvent.change(screen.getByLabelText(/Bis unter/i), {
      target: { value: '50' },
    })

    const submitBtn = screen.getByRole('button', { name: /Regel erstellen/i })
    fireEvent.click(submitBtn)

    expect(toast.error).toHaveBeenCalledWith(
      'Der Mindest-Einkaufspreis muss kleiner sein als „Bis unter“',
    )
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })

  it('clears the markup field error once the RRP preference is ticked and then saves', async () => {
    createMutation.mutateAsync.mockResolvedValue({})
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /Margenregel/i }))
    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), { target: { value: 'UVP-Regel' } })
    fireEvent.click(screen.getByRole('button', { name: /Regel erstellen/i }))
    expect(await screen.findByText(deSettings.marginRules.form.markupRequired)).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(deSettings.marginRules.form.useSupplierRrp))
    expect(screen.queryByText(deSettings.marginRules.form.markupRequired)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Regel erstellen/i }))
    await waitFor(() =>
      expect(createMutation.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ markup_percent: null, use_supplier_rrp: true }),
      ),
    )
  })

  it('shows error when markup_percent < 0 on submit', async () => {
    renderTab()

    const addBtn = screen.getByRole('button', { name: /Margenregel/i })
    fireEvent.click(addBtn)

    fireEvent.change(screen.getByLabelText(/^Bezeichnung/i), {
      target: { value: 'Negativer Aufschlag' },
    })
    fireEvent.change(screen.getByLabelText(/^Aufschlag/i), {
      target: { value: '-10' },
    })

    const submitBtn = screen.getByRole('button', { name: /Regel erstellen/i })
    fireEvent.click(submitBtn)

    expect(toast.error).toHaveBeenCalledWith('Aufschlag darf nicht negativ sein')
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })
  it('displays the top-to-bottom evaluation rule in an info popover when triggered', async () => {
    renderTab()

    const infoBtn = screen.getByRole('button', { name: deSettings.marginRules.activeRules.infoAria })
    expect(infoBtn).toBeInTheDocument()
    expect(screen.queryByText(deSettings.marginRules.activeRules.description)).not.toBeInTheDocument()

    fireEvent.click(infoBtn)
    expect(screen.getByText(deSettings.marginRules.activeRules.description)).toBeInTheDocument()
  })

  it('explains the price jump threshold in an info hint and titles the list "Regeln"', () => {
    renderTab()
    expect(screen.queryByTestId('price-jump-description')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSettings.marginRules.priceJump.infoAria }))
    expect(screen.getByTestId('price-jump-description')).toHaveTextContent(deSettings.marginRules.priceJump.infoText)
    expect(screen.getByText(deSettings.marginRules.activeRules.title)).toBeInTheDocument()
  })

  describe('below 1280px', () => {
    beforeEach(() => {
      window.innerWidth = 390
    })

    it('shows cards instead of the table', () => {
      renderTab()
      expect(screen.queryByRole('table')).not.toBeInTheDocument()
      const card = within(screen.getByTestId('margin-rule-card'))
      expect(card.getByText('Bosch Verschleißteile')).toBeInTheDocument()
      expect(card.getByText('35 %')).toBeInTheDocument()
      expect(card.getByText('Bosch')).toBeInTheDocument()
    })

    it('opens the edit dialog from the card', () => {
      renderTab()
      const card = within(screen.getByTestId('margin-rule-card'))
      fireEvent.click(card.getByRole('button', { name: /^Bearbeiten Bosch/ }))
      expect(screen.getByText(deSettings.marginRules.dialog.editTitle)).toBeInTheDocument()
    })
  })
});
