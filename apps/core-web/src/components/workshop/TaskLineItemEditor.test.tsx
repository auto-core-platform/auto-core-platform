import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import { changeUiLanguage, initI18n, i18n } from '@/lib/i18n'
import { formatNumber } from '@/lib/format'
import { deWorkshop } from '@/test/de-workshop'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import { renderWithQueryClient } from '@/test/render-with-query-client'

const tle = deWorkshop.taskLineEditor
import { TaskLineItemEditorOnPage as TaskLineItemEditor } from '@/test/task-line-editor-on-page'
import { markTaskLineItemEdit, setTaskLineItemError } from '@/lib/task-line-item-errors'

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')
// Removing a part that is on order has its own tests (features/part-cancellations).
vi.mock('./useOnOrderPartLineRemoval', () => ({
  useOnOrderPartLineRemoval: () => ({
    remove: (_lineId: string, proceed: () => void) => proceed(),
    dialog: { parts: [], wish: 'CANCEL', onWishChange: () => {}, onClose: () => {}, onConfirm: () => {} },
  }),
}))

describe('TaskLineItemEditor labor metadata', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { labor: [], parts: [] },
      isFetching: false,
    })
    ;(laborApi.useLaborOperation as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: null,
      isFetching: false,
    })
    ;(standardFeesApi.useAvailableStandardFees as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: [] })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('shows labor suggestions for description and category search terms', () => {
    vi.useFakeTimers()
    const catalogSearchMock = workshopApi.useCatalogSearch as unknown as ReturnType<
      typeof vi.fn
    >

    catalogSearchMock.mockImplementation((query: string) => {
      if (query.length >= 2) {
        return {
          data: {
            labor: [
              {
                id: 'labor-eng-001',
                code: 'ENG-001',
                description: 'Engine Oil & Filter Change',
                standardAw: 5,
                standardHours: 0.5,
                hourlyRate: 95,
                categoryName: 'Engine',
              },
            ],
            parts: [],
            meta: { laborCount: 1, partCount: 0, limit: 20 },
          },
          isFetching: false,
        }
      }

      return {
        data: undefined,
        isFetching: false,
      }
    })

    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[]}
        readOnly={false}
        onLineItemsChange={vi.fn()}
      />,
    )

    const searchInput = screen.getByLabelText(tle.searchPlaceholder)
    fireEvent.change(searchInput, { target: { value: 'oil' } })

    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(screen.getByText('ENG-001')).toBeInTheDocument()
    expect(
      screen.getByText(
        i18n.t('taskLineEditor.laborHours', { ns: 'workshop', hours: formatNumber(0.5, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }),
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/\bAW\b/)).toBeNull()
    expect(screen.getByText('Engine Oil & Filter Change')).toBeInTheDocument()
  })

  it('renders Standard AW, Actual Hours, and Efficiency for labor lines', () => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          {
            id: 'li-1',
            type: 'LABOR',
            itemNo: 'LAB-001',
            description: 'Oil service labor',
            qty: 1.5,
            unitPrice: 100,
            laborOperationId: '550e8400-e29b-41d4-a716-446655440000',
            standardAw: 1.5,
            actualHours: 2,
            internalCostRate: 55,
          },
        ]}
        readOnly={false}
        onLineItemsChange={vi.fn()}
      />,
    )

    const ratioFormatted = formatNumber(0.75, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
    const actualHours = screen.getByLabelText(`${tle.actualHoursAria}: Oil service labor`)
    expect(actualHours).toHaveValue('2,00')
    expect(actualHours).toHaveAttribute('enterkeyhint', 'done')
    // AUT-1262: the compact field still gets the 44px floor and 16px text on a coarse pointer.
    expect(actualHours).toHaveClass('pointer-coarse:min-h-11', 'pointer-coarse:text-base')
    const planned = formatNumber(1.5, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    expect(screen.getByText(i18n.t('taskLineEditor.actualOf', { ns: 'workshop', hours: planned }))).toBeInTheDocument()
    expect(
      screen.getByText(
        i18n.t('taskLineEditor.efficiency', { ns: 'workshop', ratio: ratioFormatted }),
      ),
    ).toBeInTheDocument()
  })

  it('shows catalog labor lines (12 AW, 1.2 h) as hours, not raw AW', () => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          {
            id: 'li-cat',
            type: 'LABOR',
            itemNo: 'CAT-1',
            description: 'Catalog labor',
            qty: 1.2,
            unitPrice: 100,
            laborOperationId: null,
            standardAw: 12,
            actualHours: null,
          },
        ]}
        readOnly
        onLineItemsChange={vi.fn()}
      />,
    )
    const twoDecimals = (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    expect(
      screen.getByText(i18n.t('taskLineEditor.actualPair', { ns: 'workshop', actual: '–', standard: twoDecimals(1.2) })),
    ).toBeInTheDocument()
    expect(screen.queryByText(/\b12\b/)).toBeNull()
  })

  it.each([
    { name: 'no planned time', standardAw: null, actualHours: null, text: '– / – Std.', marked: false },
    { name: 'exactly the planned time', standardAw: 12, actualHours: 1.2, text: '1,20 / 1,20 Std.', marked: false },
    { name: 'more than planned', standardAw: 12, actualHours: 1.3, text: '1,30 / 1,20 Std.', marked: true },
  ])('reads the hours of a fixed labor line with $name (AUT-4962)', ({ standardAw, actualHours, text, marked }) => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[{ id: 'l', type: 'LABOR', itemNo: 'L-1', description: 'Diagnose', qty: 1.2, unitPrice: 90, standardAw, actualHours }]}
        readOnly
        onLineItemsChange={vi.fn()}
      />,
    )
    expect(screen.getByText(text).classList.contains('text-warning')).toBe(marked)
  })

  it('stages a searched part with its stock item and marks lines without one as free text', async () => {
    vi.useFakeTimers()
    await changeUiLanguage('de')
    const onLineItemsChange = vi.fn()
    ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (query: string) => ({
        data: {
          labor: [],
          parts: query.length >= 2
            ? [
                {
                  id: 'cat-1',
                  catalogItemId: 'cat-1',
                  supplierPartNumber: 'BP-1014-ZF',
                  brand: 'ZF',
                  description: 'Brake Pads',
                  retailPrice: 74,
                  quantityOnHand: 14, quantityFree: 14,
                },
              ]
            : [],
        },
        isFetching: false,
      }),
    )
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          { id: 'p-free', type: 'PART', itemNo: 'FREE', description: 'Dichtung', qty: 1, unitPrice: 5 },
          { id: 'p-stock', type: 'PART', itemNo: 'STK', description: 'Filter', qty: 1, unitPrice: 9, catalogItemId: 'cat-2' },
        ]}
        readOnly={false}
        onLineItemsChange={onLineItemsChange}
      />,
    )

    expect(screen.getAllByText(tle.freeText)).toHaveLength(1)

    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), {
      target: { value: 'BP-1014' },
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.click(screen.getByText(/BP-1014-ZF/))
    fireEvent.click(screen.getByRole('button', { name: tle.add }))

    expect(onLineItemsChange).toHaveBeenCalledTimes(1)
    const items = onLineItemsChange.mock.calls[0][0]
    expect(items.at(-1)).toMatchObject({ itemNo: 'BP-1014-ZF', catalogItemId: 'cat-1' })
  })

  it('stages a part without brand as plain description and keeps the brand when present', async () => {
    vi.useFakeTimers()
    await changeUiLanguage('de')
    const onLineItemsChange = vi.fn()
    ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (query: string) => ({
        data: {
          labor: [],
          parts: query.length >= 2
            ? [
                { id: 'c1', catalogItemId: 'c1', supplierPartNumber: 'NB-1', brand: null, description: 'Dichtung', retailPrice: 5, quantityOnHand: 3 },
                { id: 'c2', catalogItemId: 'c2', supplierPartNumber: 'WB-2', brand: 'ZF', description: 'Filter', retailPrice: 9, quantityOnHand: 3 },
              ]
            : [],
        },
        isFetching: false,
      }),
    )
    renderWithQueryClient(
      <TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={[]} readOnly={false} onLineItemsChange={onLineItemsChange} />,
    )
    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'NB-1' } })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(screen.queryByText(/N\/A/)).toBeNull()
    expect(screen.getByText('ZF · Filter')).toBeTruthy()
    fireEvent.click(screen.getByText('NB-1'))
    fireEvent.click(screen.getByRole('button', { name: tle.add }))
    expect(onLineItemsChange.mock.calls[0][0][0]).toMatchObject({ itemNo: 'NB-1', description: 'Dichtung' })
  })

  it('hides a leading "N/A · " on saved lines without touching other text', () => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          { id: 'a', type: 'PART', itemNo: 'A', description: 'N/A · Dichtung', qty: 1, unitPrice: 5 },
          { id: 'b', type: 'PART', itemNo: 'B', description: 'Filter N/A · vorn', qty: 1, unitPrice: 5 },
          { id: 'c', type: 'PART', itemNo: 'C', description: 'ZF · Bremse', qty: 1, unitPrice: 5 },
        ]}
        readOnly
        onLineItemsChange={vi.fn()}
      />,
    )
    expect(screen.getByText('Dichtung')).toBeTruthy()
    expect(screen.queryByText('N/A · Dichtung')).toBeNull()
    expect(screen.getByText('Filter N/A · vorn')).toBeTruthy()
    expect(screen.getByText('ZF · Bremse')).toBeTruthy()
  })

  it('shows the item number once when the text starts with it, with or without the brand', () => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          { id: 'a', type: 'PART', itemNo: 'W-100', description: 'W-100 - Wischerblatt', qty: 1, unitPrice: 5, catalogItemId: 'c1' },
          { id: 'b', type: 'PART', itemNo: 'W-200', description: 'ZF · W-200 - Wischerarm', qty: 1, unitPrice: 5, catalogItemId: 'c2' },
          { id: 'c', type: 'PART', itemNo: 'W-3', description: 'W-300 Motor', qty: 1, unitPrice: 5, catalogItemId: 'c3' },
        ]}
        readOnly
        onLineItemsChange={vi.fn()}
      />,
    )
    expect(screen.getByText('W-100 - Wischerblatt')).toBeInTheDocument()
    expect(screen.queryByText('W-100')).toBeNull()
    expect(screen.queryByText('W-200')).toBeNull()
    expect(screen.getByText('W-3')).toBeInTheDocument()
  })

  it('stages a master-part hit without a stock link so it stays free text', async () => {
    vi.useFakeTimers()
    await changeUiLanguage('de')
    const onLineItemsChange = vi.fn()
    ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (query: string) => ({
        data: {
          labor: [],
          parts: query.length >= 2
            ? [
                {
                  id: 'master-1',
                  catalogItemId: null,
                  supplierPartNumber: 'MP-77',
                  brand: 'Bosch',
                  description: 'Wiper',
                  retailPrice: null,
                  quantityOnHand: 0,
                },
              ]
            : [],
        },
        isFetching: false,
      }),
    )
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[]}
        readOnly={false}
        onLineItemsChange={onLineItemsChange}
      />,
    )

    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), {
      target: { value: 'MP-77' },
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    fireEvent.click(screen.getByText('MP-77'))
    fireEvent.click(screen.getByRole('button', { name: tle.add }))

    const items = onLineItemsChange.mock.calls[0][0]
    expect(items[0]).toMatchObject({ itemNo: 'MP-77', catalogItemId: null })
  })

  it('sums parts, labor and fees below the lines once a task has more than one kind', async () => {
    await changeUiLanguage('en')
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          {
            id: 'fee-1',
            type: 'FEE',
            itemNo: 'LEIH',
            description: 'Leihwagen',
            qty: 2,
            unitPrice: 35,
          },
          { id: 'part-1', type: 'PART', itemNo: 'FI-1', description: 'Filter', qty: 1, unitPrice: 12 },
        ]}
        readOnly={true}
        onLineItemsChange={vi.fn()}
      />,
    )

    const subtotals = screen.getByTestId('task-line-subtotals')
    expect(subtotals).toHaveTextContent(/12[,.]00/)
    expect(subtotals).toHaveTextContent(new RegExp(`${i18n.t('taskLineEditor.subtotals.fees', { ns: 'workshop' })}.*70[,.]00`))
  })

  describe('values above the column cap (AUT-2495)', () => {
    function renderEditor(onLineItemsChange = vi.fn()) {
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          taskId='task-1'
          lineItems={[
            { id: 'p-1', type: 'PART', itemNo: 'PAD-1', description: 'Pad', qty: 2, unitPrice: 74 },
          ]}
          readOnly={false}
          onLineItemsChange={onLineItemsChange}
        />,
      )
      return onLineItemsChange
    }

    it('shows the field error, keeps the typed price and does not save', async () => {
      await changeUiLanguage('de')
      const onChange = renderEditor()
      const input = screen.getByLabelText('Einzelpreis für Position Pad')
      fireEvent.change(input, { target: { value: '99999999999' } })
      fireEvent.blur(input)

      expect(await screen.findByRole('alert')).toHaveTextContent('Preis zu hoch (max. 99.999.999,99)')
      expect(input).toHaveValue('99999999999')
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(onChange).not.toHaveBeenCalled()
    })

    it('shows the quantity error and keeps the value', async () => {
      await changeUiLanguage('en')
      const onChange = renderEditor()
      const input = screen.getByLabelText('Quantity for item Pad')
      fireEvent.change(input, { target: { value: '1000000000000000' } })
      fireEvent.blur(input)

      expect(await screen.findByRole('alert')).toHaveTextContent('Quantity too high')
      expect(input).toHaveValue('1000000000000000')
      expect(onChange).not.toHaveBeenCalled()
    })

    it('goes back to the saved price when the refusal is dropped by a later save', async () => {
      await changeUiLanguage('de')
      markTaskLineItemEdit('task-1', { id: 'p-1', field: 'unitPrice' })
      act(() => setTaskLineItemError('task-1', 'Die Summe ist zu hoch', { id: 'p-1', field: 'unitPrice', value: 9_999_999.99 }))
      renderEditor()
      const input = screen.getByLabelText('Einzelpreis für Position Pad')
      expect(input).toHaveValue('9999999,99')
      expect(await screen.findByRole('alert')).toHaveTextContent('Die Summe ist zu hoch')

      act(() => setTaskLineItemError('task-1', null))

      await waitFor(() => expect(input).toHaveValue('74,00'))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(input).not.toHaveAttribute('aria-invalid')
    })

    it('saves the exact maximum and clears the error', async () => {
      await changeUiLanguage('de')
      const onChange = renderEditor()
      const input = screen.getByLabelText('Einzelpreis für Position Pad')
      fireEvent.change(input, { target: { value: '100000000' } })
      fireEvent.blur(input)
      expect(await screen.findByRole('alert')).toBeInTheDocument()

      fireEvent.change(input, { target: { value: '99999999.99' } })
      fireEvent.blur(input)

      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
      expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ id: 'p-1', unitPrice: 99_999_999.99 })])
    })
  })

  describe('resolved labor time and rate', () => {
    const operation = {
      id: 'labor-eng-001',
      code: 'ENG-001',
      description: 'Engine Oil & Filter Change',
      standardAw: 5,
      standardHours: 0.5,
      hourlyRate: 95,
      categoryName: 'Engine',
    }

    function mockSuggestion() {
      ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockImplementation(
        (query: string) => ({
          data:
            query.length >= 2
              ? {
                  labor: [operation],
                  parts: [],
                  meta: { laborCount: 1, partCount: 0, limit: 20 },
                }
              : undefined,
          isFetching: false,
        }),
      )
    }

    async function stageOperation(onLineItemsChange = vi.fn(), withContext = true) {
      mockSuggestion()
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          laborContext={withContext ? { vehicleId: 'veh-1', customerId: 'cus-1', date: '2027-01-15' } : undefined}
          taskId='task-1'
          lineItems={[]}
          readOnly={false}
          onLineItemsChange={onLineItemsChange}
        />,
      )
      fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), {
        target: { value: 'oil' },
      })
      fireEvent.click(await screen.findByText('ENG-001'))
      return onLineItemsChange
    }

    it('adds the line with the resolved quantity and rate and shows one hint', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        standardAw: 7.5,
        standardHours: 0.75,
        hourlyRate: 80,
        timeSource: 'FITMENT',
        rateSource: 'PRICE_GROUP',
      })

      const onLineItemsChange = await stageOperation()

      expect(await screen.findByText(tle.resolvedHint.both)).toBeInTheDocument()
      expect(laborApi.fetchResolvedLaborOperation).toHaveBeenCalledWith(
        'labor-eng-001',
        'veh-1',
        'cus-1',
        '2027-01-15',
      )
      expect(screen.getByPlaceholderText(tle.qtyPlaceholder)).toHaveValue('0,75')

      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({
          type: 'LABOR',
          qty: 0.75,
          unitPrice: 80,
          standardAw: 0.75,
          laborOperationId: 'labor-eng-001',
        }),
      ])
    })

    it('prefills three decimals with a comma so they are not read as thousands (AUT-4052)', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        standardAw: 11.25,
        standardHours: 1.125,
        hourlyRate: 80,
        timeSource: 'FITMENT',
        rateSource: 'PRICE_GROUP',
      })

      const onLineItemsChange = await stageOperation()
      expect(await screen.findByText(tle.resolvedHint.both)).toBeInTheDocument()
      expect(screen.getByPlaceholderText(tle.qtyPlaceholder)).toHaveValue('1,125')

      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ qty: 1.125 })])
    })

    it('does not add the line on Enter while the resolver is still pending', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
        new Promise(() => {}),
      )

      const onLineItemsChange = await stageOperation()
      const qtyInput = screen.getByPlaceholderText(tle.qtyPlaceholder)
      fireEvent.keyDown(qtyInput, { key: 'Enter' })

      expect(onLineItemsChange).not.toHaveBeenCalled()
    })

    it('shows no hint and keeps the operation values when nothing resolved from fitment or group', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        standardAw: 5,
        standardHours: 0.5,
        hourlyRate: 95,
        timeSource: 'OPERATION',
        rateSource: 'OPERATION',
      })

      const onLineItemsChange = await stageOperation()

      await waitFor(() => expect(screen.getByRole('button', { name: tle.add })).toBeEnabled())
      expect(screen.queryByText(tle.resolvedHint.both)).not.toBeInTheDocument()
      expect(screen.queryByText(tle.resolvedHint.fitment)).not.toBeInTheDocument()
      expect(screen.queryByText(tle.resolvedHint.priceGroup)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({ qty: 0.5, unitPrice: 95 }),
      ])
    })

    it('keeps the operation values when the resolver fails', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null)

      const onLineItemsChange = await stageOperation()

      await waitFor(() => expect(screen.getByRole('button', { name: tle.add })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({ qty: 0.5, unitPrice: 95 }),
      ])
    })

    const candidate = (fitmentId: string | null, standardHours: number, engineCode: string | null) => ({
      fitmentId,
      standardAw: standardHours * 10,
      standardHours,
      make: fitmentId ? 'Volkswagen' : null,
      model: fitmentId ? 'Golf VII' : null,
      yearFrom: fitmentId ? 2012 : null,
      yearTo: fitmentId ? 2019 : null,
      engineCode,
    })

    it('asks for a time when it is ambiguous and adds the chosen one (AUT-4329)', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        standardAw: null,
        standardHours: null,
        hourlyRate: 80,
        timeSource: 'AMBIGUOUS',
        rateSource: 'OPERATION',
        ambiguityReason: 'ENGINE_CODE_MISSING',
        candidates: [candidate(null, 1, null), candidate('fit-1', 1.8, 'CJSA')],
      })

      const onLineItemsChange = await stageOperation()

      expect(await screen.findByText(tle.timeChoice.title.ENGINE_CODE_MISSING)).toBeInTheDocument()
      expect(screen.getByPlaceholderText(tle.qtyPlaceholder)).toHaveValue('')
      expect(screen.getByText(tle.addNeedsTime)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: tle.add })).toHaveAttribute('aria-disabled', 'true')
      for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked()
      fireEvent.keyDown(screen.getByPlaceholderText(tle.qtyPlaceholder), { key: 'Enter' })
      expect(onLineItemsChange).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('radio', { name: /Golf VII · 2012–2019 · CJSA/ }))
      expect(screen.queryByText(tle.addNeedsTime)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: tle.add })).toHaveAttribute('aria-disabled', 'false')
      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({
          qty: 1.8,
          standardAw: 1.8,
          standardTimeSource: 'CHOSEN',
          standardTimeFitmentId: 'fit-1',
        }),
      ])
    })

    it('records a sure fitment time as the vehicle time (AUT-4329)', async () => {
      ;(laborApi.fetchResolvedLaborOperation as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        standardAw: 7.5,
        standardHours: 0.75,
        hourlyRate: 80,
        timeSource: 'FITMENT',
        rateSource: 'OPERATION',
      })

      const onLineItemsChange = await stageOperation()
      await screen.findByText(tle.resolvedHint.fitment)
      expect(screen.queryByTestId('labor-time-choice')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({ standardTimeSource: 'VEHICLE' }),
      ])
    })

    it.each([
      ['VEHICLE', tle.timeSource.VEHICLE],
      ['GENERAL', tle.timeSource.GENERAL],
      ['CHOSEN', tle.timeSource.CHOSEN],
    ] as const)('shows the %s source on a saved line (AUT-4329)', (standardTimeSource, label) => {
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          taskId='task-1'
          lineItems={[
            { id: 'l-1', type: 'LABOR', itemNo: 'BRK', description: 'Brakes', qty: 1, unitPrice: 90, standardAw: 1, standardTimeSource },
          ]}
          readOnly
          onLineItemsChange={vi.fn()}
        />,
      )

      expect(screen.getByText(label)).toBeInTheDocument()
    })

    it('does not call the resolver without vehicle and customer', async () => {
      const onLineItemsChange = await stageOperation(vi.fn(), false)

      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(laborApi.fetchResolvedLaborOperation).not.toHaveBeenCalled()
      expect(onLineItemsChange).toHaveBeenCalledWith([
        expect.objectContaining({ qty: 0.5, unitPrice: 95 }),
      ])
    })
  })

  it('offers the typed text as free-text labor, part or fee without a catalog match and adds a line without stock link', async () => {
    vi.useFakeTimers()
    const onLineItemsChange = vi.fn()
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[]}
        readOnly={false}
        onLineItemsChange={onLineItemsChange}
      />,
    )

    fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), {
      target: { value: 'Ölwechsel' },
    })
    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(screen.getByText(tle.noResults)).toBeInTheDocument()
    expect(screen.getByText('„Ölwechsel“ als Teil hinzufügen')).toBeInTheDocument()
    expect(screen.getByText('„Ölwechsel“ als Gebühr hinzufügen')).toBeInTheDocument()

    fireEvent.click(screen.getByText('„Ölwechsel“ als Arbeit hinzufügen'))
    fireEvent.change(screen.getByLabelText(tle.newRateAria), { target: { value: '96' } })
    fireEvent.click(screen.getByRole('button', { name: tle.add }))

    expect(onLineItemsChange).toHaveBeenCalledTimes(1)
    const [items] = onLineItemsChange.mock.calls[0] as [Array<Record<string, unknown>>]
    expect(items[0]).toMatchObject({
      type: 'LABOR',
      description: 'Ölwechsel',
      qty: 1,
      catalogItemId: null,
    })
    expect(items[0].laborOperationId).toBeUndefined()
  })

  it('shows the free-text badge on a free-text labor line but not on a catalog labor line', () => {
    renderWithQueryClient(
      <TaskLineItemEditor
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[
          { id: 'a', type: 'LABOR', itemNo: 'Diagnose', description: 'Diagnose', qty: 1, unitPrice: 90 },
          {
            id: 'b',
            type: 'LABOR',
            itemNo: 'ENG-001',
            description: 'Ölwechsel',
            qty: 1,
            unitPrice: 95,
            laborOperationId: 'op-1',
          },
        ]}
        readOnly={false}
        onLineItemsChange={vi.fn()}
      />,
    )
    expect(screen.getAllByText(tle.freeText)).toHaveLength(1)
  })

  describe('AUT-2500 silent input errors', () => {
    const item = { id: 'li-1', type: 'PART' as const, itemNo: 'P-1', description: 'Filter', qty: 2, unitPrice: 10 }

    function renderLine(onLineItemsChange = vi.fn()) {
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          taskId='task-1'
          lineItems={[item]}
          readOnly={false}
          onLineItemsChange={onLineItemsChange}
        />,
      )
      return {
        onLineItemsChange,
        qty: screen.getByRole('textbox', { name: tle.quantityAria.replace('{{name}}', 'Filter') }),
        price: screen.getByRole('textbox', { name: tle.unitPriceAria.replace('{{name}}', 'Filter') }),
      }
    }

    it.each(['0', 'abc', '-3'])('keeps %s in the quantity field with an error and sends nothing', (value) => {
      const { qty, onLineItemsChange } = renderLine()
      fireEvent.change(qty, { target: { value } })
      fireEvent.blur(qty)

      expect(qty).toHaveValue(value)
      expect(qty).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert')).toBeVisible()
      expect(onLineItemsChange).not.toHaveBeenCalled()
    })

    it('accepts 0,5 and 1,25 as quantities without an error and shows them with a comma', () => {
      const { qty, onLineItemsChange } = renderLine()
      fireEvent.change(qty, { target: { value: '0,5' } })
      fireEvent.blur(qty)
      expect(qty).not.toHaveAttribute('aria-invalid')
      expect(onLineItemsChange).toHaveBeenLastCalledWith([expect.objectContaining({ qty: 0.5 })])
      fireEvent.change(qty, { target: { value: '1,25' } })
      fireEvent.blur(qty)
      expect(onLineItemsChange).toHaveBeenLastCalledWith([expect.objectContaining({ qty: 1.25 })])
    })

    it('removes a line from its menu', async () => {
      const { onLineItemsChange } = renderLine()
      await chooseFromMoreMenu(tle.lineMenu.replace('{{name}}', 'Filter'), tle.removeLine)
      await waitFor(() => expect(onLineItemsChange).toHaveBeenCalledWith([]))
    })

    it('saves the actual hours of a labor line', () => {
      const onLineItemsChange = vi.fn()
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          taskId='task-1'
          lineItems={[{ id: 'a', type: 'LABOR', itemNo: 'L-1', description: 'Diagnose', qty: 1, unitPrice: 90, actualHours: 1 }]}
          readOnly={false}
          onLineItemsChange={onLineItemsChange}
        />,
      )
      const hours = screen.getByRole('textbox', { name: `${tle.actualHoursAria}: Diagnose` })
      fireEvent.change(hours, { target: { value: '2' } })
      fireEvent.blur(hours)
      expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ actualHours: 2 })])
    })

    it('hides a cancelled line and keeps it out of the total (AUT-2706)', () => {
      renderWithQueryClient(
        <TaskLineItemEditor
          workshopOrderId='wo-1'
          taskId='task-1'
          lineItems={[
            item,
            { id: 'gone', type: 'PART', itemNo: 'GONE-1', description: 'Gone', qty: 5, unitPrice: 100, partExecutionStatus: 'CANCELLED' },
          ]}
          readOnly={false}
          onLineItemsChange={vi.fn()}
        />,
      )
      expect(screen.queryByText('GONE-1')).toBeNull()
      expect(screen.getByText('P-1')).toBeInTheDocument()
      expect(screen.queryByText(/500/)).toBeNull()
    })

    it('shows the quantities read-only', () => {
      renderWithQueryClient(
        <TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={[item]} readOnly onLineItemsChange={vi.fn()} />,
      )
      expect(screen.queryByRole('textbox', { name: tle.quantityAria.replace('{{name}}', 'Filter') })).toBeNull()
    })

    it('gives every input of the line table and the quick-entry row an accessible name', () => {
      renderLine()
      const inputs = [...screen.getAllByRole('textbox'), screen.getByRole('combobox', { name: tle.searchPlaceholder })]
      expect(inputs.length).toBeGreaterThanOrEqual(3)
      inputs.forEach((box) => expect(box).toHaveAccessibleName())
      expect(screen.getByRole('textbox', { name: tle.quantityAria.replace('{{name}}', 'Filter') })).toBeInTheDocument()
      openMoreMenu(tle.lineMenu.replace('{{name}}', 'Filter'))
      expect(screen.getByRole('menuitem', { name: tle.removeLine })).toBeInTheDocument()
    })

    it('keeps -3 in the quantity field with an error and sends nothing', () => {
      const { qty, onLineItemsChange } = renderLine()
      fireEvent.change(qty, { target: { value: '-3' } })
      fireEvent.blur(qty)

      expect(qty).toHaveValue('-3')
      expect(qty).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert')).toHaveTextContent(tle.error.qtyPositive)
      expect(onLineItemsChange).not.toHaveBeenCalled()
    })

    it('clears the error and saves once the value is corrected', () => {
      const { qty, onLineItemsChange } = renderLine()
      fireEvent.change(qty, { target: { value: '0' } })
      fireEvent.blur(qty)
      expect(qty).toHaveAttribute('aria-invalid', 'true')

      fireEvent.change(qty, { target: { value: '4' } })
      expect(qty).not.toHaveAttribute('aria-invalid')
      fireEvent.blur(qty)
      expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ qty: 4 })])
    })

    it('saves a quantity with a decimal comma on blur', () => {
      const { qty, onLineItemsChange } = renderLine()
      fireEvent.change(qty, { target: { value: '2,5' } })
      fireEvent.blur(qty)
      expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ qty: 2.5 })])
    })

    it('saves a price with a decimal comma on Enter', () => {
      const { price, onLineItemsChange } = renderLine()
      fireEvent.change(price, { target: { value: '95,50' } })
      price.focus()
      fireEvent.keyDown(price, { key: 'Enter' })
      expect(price).not.toHaveFocus()
      expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ unitPrice: 95.5 })])
    })

    it('flags text and too many decimals in the price and keeps the input', () => {
      const { price, onLineItemsChange } = renderLine()
      fireEvent.change(price, { target: { value: '12,345' } })
      fireEvent.blur(price)
      expect(price).toHaveValue('12,345')
      expect(screen.getByRole('alert')).toHaveTextContent(tle.error.tooManyDecimals)

      fireEvent.change(price, { target: { value: 'abc' } })
      fireEvent.blur(price)
      expect(price).toHaveAttribute('aria-invalid', 'true')
      expect(onLineItemsChange).not.toHaveBeenCalled()
    })

    it('offers to add only once a position is picked and keeps a wrong quantity with its error', async () => {
      vi.useFakeTimers()
      ;(workshopApi.useCatalogSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        data: {
          labor: [],
          parts: [{ id: 'p1', catalogItemId: 'c1', supplierPartNumber: 'SP-1', brand: 'Bosch', description: 'Filter', retailPrice: 5, quantityOnHand: 3 }],
        },
        isFetching: false,
      })
      renderWithQueryClient(
        <TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={[]} readOnly={false} onLineItemsChange={vi.fn()} />,
      )
      expect(screen.queryByRole('button', { name: tle.add })).not.toBeInTheDocument()

      fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'SP' } })
      await act(async () => {
        vi.advanceTimersByTime(400)
      })
      fireEvent.click(screen.getByText('SP-1'))

      expect(screen.getByRole('button', { name: tle.add })).toHaveAttribute('aria-disabled', 'false')

      fireEvent.change(screen.getByRole('textbox', { name: tle.newQtyAria }), { target: { value: '-3' } })
      fireEvent.click(screen.getByRole('button', { name: tle.add }))
      expect(screen.getByRole('textbox', { name: tle.newQtyAria })).toHaveValue('-3')
      expect(screen.getByRole('alert')).toHaveTextContent(tle.error.qtyPositive)
    })
  })

  describe('standard fees (AUT-4070)', () => {
    const fees = [
      { id: 'fee-oil', name: 'Altölentsorgung', netPrice: 0.8, taxRate: 19 },
      { id: 'fee-tyre', name: 'Reifenentsorgung', netPrice: 2.5, taxRate: 19 },
    ]
    const offer = (data: typeof fees | undefined) =>
      (standardFeesApi.useAvailableStandardFees as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data })

    async function search(text: string) {
      fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: text } })
      await act(async () => {
        vi.advanceTimersByTime(400)
      })
    }

    async function renderEditor(lineItems: Parameters<typeof TaskLineItemEditor>[0]['lineItems'] = []) {
      vi.useFakeTimers()
      await changeUiLanguage('de')
      const onLineItemsChange = vi.fn()
      renderWithQueryClient(
        <TaskLineItemEditor workshopOrderId='wo-1' taskId='task-1' lineItems={lineItems} readOnly={false} onLineItemsChange={onLineItemsChange} />,
      )
      return onLineItemsChange
    }

    const tyreLine = { id: 'l1', type: 'FEE' as const, itemNo: 'GEB', description: 'Reifenentsorgung', qty: 4, unitPrice: 2.5, standardFeeId: 'fee-tyre' }

    it('adds a found fee with its price in two clicks, apart from other fees', async () => {
      offer(fees)
      const onLineItemsChange = await renderEditor([tyreLine])
      await search('altöl')

      expect(screen.getByText(formatNumber(0.8, { minimumFractionDigits: 2 }), { exact: false })).toBeTruthy()
      fireEvent.click(screen.getByRole('option', { name: /Altölentsorgung/ }))
      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      const next = onLineItemsChange.mock.calls[0][0]
      expect(next).toHaveLength(2)
      expect(next[1]).toMatchObject({ type: 'FEE', description: 'Altölentsorgung', qty: 1, unitPrice: 0.8, standardFeeId: 'fee-oil', taxRate: 19 })
    })

    it('adds up the same fee on one line', async () => {
      offer(fees)
      const onLineItemsChange = await renderEditor([tyreLine])
      await search('reifenents')

      fireEvent.click(screen.getByRole('option', { name: /Reifenentsorgung/ }))
      fireEvent.click(screen.getByRole('button', { name: tle.add }))

      expect(onLineItemsChange.mock.calls[0][0]).toMatchObject([{ id: 'l1', qty: 5 }])
    })

    it.each([
      ['no fee matches', fees, 'zzz'],
      ['the fees are not loaded', undefined, 'altöl'],
    ])('offers no fee when %s', async (_case, data, text) => {
      offer(data)
      await renderEditor()
      await search(text)

      expect(screen.queryByText(tle.feeGroup)).toBeNull()
      expect(screen.getByText(tle.noResults)).toBeTruthy()
    })

    it('marks only untouched automatic lines', async () => {
      offer([])
      await renderEditor([{ ...tyreLine, standardFeeAuto: true }, { ...tyreLine, id: 'l2', description: 'Von Hand' }])

      expect(screen.getAllByText(tle.feeAuto)).toHaveLength(1)
    })
  })
})
