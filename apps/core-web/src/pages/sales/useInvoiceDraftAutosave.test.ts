import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreateInvoicePayload, useUpdateInvoice } from '@/api/sales'
import type { Customer, Invoice } from '@/api/types'
import { DOCUMENT_AUTOSAVE_DEBOUNCE_MS } from '@/hooks/useDebouncedAutoSave'
import type { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import { useInvoiceDraftAutosave } from './useInvoiceDraftAutosave'

type Editor = ReturnType<typeof useInvoiceEditor>
type UpdateMutation = ReturnType<typeof useUpdateInvoice>

const customer = { id: 'cust-1', email: 'ada@example.com' } as unknown as Customer

const invoice = {
  id: 'inv-1',
  status: 'DRAFT',
  sales_order_id: 'so-1',
  customer,
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  notes: 'Danke',
  items: [
    {
      id: 'line-1',
      catalog_item_id: null,
      workshop_task_line_item_id: 'wtl-workshop-1',
      description: 'Brake pads',
      quantity: '1',
      unit_price: '1',
      tax_rate: '20',
    },
  ],
} as unknown as Invoice

const editorWith = (overrides: Partial<Editor> = {}) =>
  ({
    customer,
    items: [],
    isValid: true,
    hydrateFromSnapshot: vi.fn(),
    ...overrides,
  }) as unknown as Editor

const renderAutosave = ({
  editor = editorWith(),
  loaded = invoice,
  mutateAsync = vi.fn(),
  buildPayload = vi.fn(() => null),
  paused = false,
}: {
  editor?: Editor
  loaded?: Invoice | null
  mutateAsync?: ReturnType<typeof vi.fn>
  buildPayload?: () => CreateInvoicePayload | null
  paused?: boolean
} = {}) => {
  const draftNotesRef: { current: string | undefined } = { current: undefined }
  const hook = renderHook(({ isPaused }: { isPaused: boolean }) =>
    useInvoiceDraftAutosave({
      invoiceId: 'inv-1',
      invoice: loaded ?? undefined,
      editor,
      updateInvoiceMutation: { mutateAsync } as unknown as UpdateMutation,
      buildPayload,
      draftNotesRef,
      paused: isPaused,
    }),
    { initialProps: { isPaused: paused } },
  )
  return { ...hook, draftNotesRef }
}

describe('useInvoiceDraftAutosave', () => {
  it('loads the saved draft into the editor', () => {
    const editor = editorWith()

    renderAutosave({ editor })

    expect(editor.hydrateFromSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        customer,
        items: [
          expect.objectContaining({
            id: 'line-1',
            workshop_task_line_item_id: 'wtl-workshop-1',
            description: 'Brake pads',
            quantity: 1,
            unit_price: 1,
            tax_rate: 20,
          }),
        ],
      }),
    )
  })

  it('names the group and rule of a stored priced line, nothing for a manual one (AUT-4354)', () => {
    const editor = editorWith()
    const priced = { ...invoice.items[0], price_group_code: 'WERK', price_rule_name: 'Bremsen' }
    const loaded = {
      ...invoice,
      items: [
        { ...priced, price_source: 'GROUP_RULE' },
        { ...priced, id: 'line-2', price_source: 'MANUAL' },
      ],
    } as unknown as Invoice

    renderAutosave({ editor, loaded })

    const [group, manual] = vi.mocked(editor.hydrateFromSnapshot).mock.calls[0]![0].items
    expect(group.price_note).toEqual({ groupCode: 'WERK', ruleName: 'Bremsen' })
    expect(manual.price_note).toBeUndefined()
  })

  it('keeps the saved notes in the ref the page builds the payload from', () => {
    const { draftNotesRef } = renderAutosave()

    expect(draftNotesRef.current).toBe('Danke')
  })

  it('WHEN there is no draft to load THEN nothing is saved', () => {
    const mutateAsync = vi.fn()
    const buildPayload = vi.fn(() => ({
      customerId: 'cust-1',
      items: [{ catalogItemId: undefined, description: 'Brake pads', quantity: 1, unitPrice: 1, taxRate: 20 }],
      notes: undefined,
    }))

    // Leaving sends whatever still waits.
    const { result, unmount } = renderAutosave({ loaded: null, mutateAsync, buildPayload })
    expect(result.current.isLoaded).toBe(false)
    unmount()

    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('starts idle', () => {
    const { result } = renderAutosave()

    expect(result.current.saveStatus).toBe('idle')
    expect(result.current.isLoaded).toBe(true)
  })

  describe('re-arming', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('does not arm another save when the page re-renders without an edit', async () => {
      const mutateAsync = vi.fn(() => new Promise<unknown>(() => {}))
      const editor = editorWith({
        customer,
        items: [
          {
            tempId: 'line-1',
            id: 'line-1',
            description: 'Brake pads premium',
            quantity: 1,
            unit_price: 1,
            tax_rate: 20,
          },
        ],
      })
      const buildPayload = () => ({
        customerId: 'cust-1',
        items: [
          {
            catalogItemId: undefined,
            description: 'Brake pads premium',
            quantity: 1,
            unitPrice: 1,
            taxRate: 20,
          },
        ],
        notes: undefined,
      })

      const { rerender } = renderAutosave({ editor, mutateAsync, buildPayload })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      expect(mutateAsync).toHaveBeenCalledTimes(1)

      rerender({ isPaused: false })
      rerender({ isPaused: false })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })

      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })
  })

  describe('paused', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const editedPayload = () => ({
      customerId: 'cust-1',
      items: [{ catalogItemId: undefined, description: 'Brake pads premium', quantity: 1, unitPrice: 1, taxRate: 20 }],
      notes: undefined,
    })

    it('saves nothing while paused and saves the edit once it resumes', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const { rerender } = renderAutosave({ mutateAsync, buildPayload: editedPayload, paused: true })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 3)
      })
      expect(mutateAsync).not.toHaveBeenCalled()

      rerender({ isPaused: false })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'inv-1', payload: expect.objectContaining({ customerId: 'cust-1' }) }),
      )
    })

    it('flushes the pending edit when the page is left while paused', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const { unmount } = renderAutosave({ mutateAsync, buildPayload: editedPayload, paused: true })

      unmount()

      expect(mutateAsync).toHaveBeenCalledTimes(1)
      expect(mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ items: [expect.objectContaining({ description: 'Brake pads premium' })] }),
        }),
      )
    })

    it('saves the edit still waiting for the debounce when the page is left', () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const { unmount } = renderAutosave({ mutateAsync, buildPayload: editedPayload })

      unmount()

      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })

    it('does not report "saved" while paused', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const { result, rerender } = renderAutosave({ mutateAsync, buildPayload: editedPayload })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      expect(result.current.saveStatus).toBe('saved')

      rerender({ isPaused: true })

      expect(result.current.saveStatus).toBe('idle')
    })
  })

  describe('held-back input', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const payload = () => ({
      customerId: 'cust-1',
      items: [{ catalogItemId: undefined, description: '', quantity: -2, unitPrice: 1, taxRate: 20 }],
      notes: undefined,
    })

    const fixedPayload = () => ({ ...payload(), items: [{ ...payload().items[0], description: 'Pads', quantity: 2 }] })

    it('shows "invalid" and sends nothing once an edit makes the draft invalid', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const editor = editorWith({ isValid: true })
      let current = fixedPayload()
      const { result, rerender } = renderAutosave({ editor, mutateAsync, buildPayload: () => current })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })
      mutateAsync.mockClear()

      current = payload()
      ;(editor as { isValid: boolean }).isValid = false
      rerender({ isPaused: false })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })

      expect(result.current.saveStatus).toBe('invalid')
      expect(mutateAsync).not.toHaveBeenCalled()
    })

    it('returns to "saved" after the input is corrected', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const editor = editorWith({ isValid: true })
      let current = fixedPayload()
      const { result, rerender } = renderAutosave({ editor, mutateAsync, buildPayload: () => current })
      current = payload()
      ;(editor as { isValid: boolean }).isValid = false
      rerender({ isPaused: false })
      expect(result.current.saveStatus).toBe('invalid')

      current = { ...fixedPayload(), notes: undefined, supplyDateFrom: '2026-09-22' } as unknown as typeof current
      ;(editor as { isValid: boolean }).isValid = true
      rerender({ isPaused: false })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      expect(result.current.saveStatus).toBe('saved')
    })

    it('stays idle when the draft opens already invalid and nothing was edited', async () => {
      const stored = {
        customerId: 'cust-1',
        items: [
          {
            catalogItemId: undefined,
            workshopTaskLineItemId: 'wtl-workshop-1',
            description: 'Brake pads',
            quantity: 1,
            unitPrice: 1,
            taxRate: 20,
          },
        ],
        supplyDateFrom: '2026-09-21',
        supplyDateTo: null,
        notes: 'Danke',
      }
      const { result } = renderAutosave({
        editor: editorWith({ isValid: false }),
        buildPayload: () => stored as unknown as CreateInvoicePayload,
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })
      expect(result.current.saveStatus).toBe('idle')
    })

    it('shows "invalid" again when an invalid stored draft is saved valid and then edited back', async () => {
      const mutateAsync = vi.fn().mockResolvedValue(undefined)
      const editor = editorWith({ isValid: false })
      const withQuantity = (quantity: number) =>
        ({
          customerId: 'cust-1',
          items: [
            {
              catalogItemId: undefined,
              workshopTaskLineItemId: 'wtl-workshop-1',
              description: 'Brake pads',
              quantity,
              unitPrice: 1,
              taxRate: 20,
            },
          ],
          supplyDateFrom: '2026-09-21',
          supplyDateTo: null,
          notes: 'Danke',
        }) as unknown as CreateInvoicePayload
      let current = withQuantity(0)
      const { result, rerender } = renderAutosave({ editor, mutateAsync, buildPayload: () => current })
      expect(result.current.saveStatus).toBe('idle')

      current = withQuantity(2)
      ;(editor as { isValid: boolean }).isValid = true
      rerender({ isPaused: false })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS)
      })
      expect(result.current.saveStatus).toBe('saved')

      current = withQuantity(0)
      ;(editor as { isValid: boolean }).isValid = false
      rerender({ isPaused: false })
      expect(result.current.saveStatus).toBe('invalid')
    })
  })
})

describe('useInvoiceDraftAutosave with an invalid date (AUT-3256)', () => {
  it('saves nothing and reports the draft as not saved', async () => {
    vi.useFakeTimers()
    const mutateAsync = vi.fn()
    const { result } = renderAutosave({
      mutateAsync,
      buildPayload: () => ({ customerId: 'cust-1', items: [] }) as unknown as CreateInvoicePayload,
    })
    act(() => {
      result.current.invalidDates.report.dueDate(true)
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS * 2)
    })

    expect(mutateAsync).not.toHaveBeenCalled()
    expect(result.current.saveStatus).toBe('invalid')
    vi.useRealTimers()
  })
})
