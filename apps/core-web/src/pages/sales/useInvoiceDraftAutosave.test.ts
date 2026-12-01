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
    hydrateFromSnapshot: vi.fn(),
    ...overrides,
  }) as unknown as Editor

const renderAutosave = ({
  editor = editorWith(),
  loaded = invoice,
  mutateAsync = vi.fn(),
  buildPayload = vi.fn(() => null),
}: {
  editor?: Editor
  loaded?: Invoice | null
  mutateAsync?: ReturnType<typeof vi.fn>
  buildPayload?: () => CreateInvoicePayload | null
} = {}) => {
  const draftNotesRef: { current: string | undefined } = { current: undefined }
  const hook = renderHook(() =>
    useInvoiceDraftAutosave({
      invoiceId: 'inv-1',
      invoice: loaded ?? undefined,
      editor,
      updateInvoiceMutation: { mutateAsync } as unknown as UpdateMutation,
      buildPayload,
      draftNotesRef,
    }),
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

  it('keeps the saved notes in the ref the page builds the payload from', () => {
    const { draftNotesRef } = renderAutosave()

    expect(draftNotesRef.current).toBe('Danke')
  })

  it('does not save when there is no draft to load', async () => {
    const mutateAsync = vi.fn()
    const buildPayload = vi.fn(() => ({
      customerId: 'cust-1',
      items: [{ catalogItemId: undefined, description: 'Brake pads', quantity: 1, unitPrice: 1, taxRate: 20 }],
      notes: undefined,
    }))

    renderAutosave({ loaded: null, mutateAsync, buildPayload })
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100))

    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('starts idle', () => {
    const { result } = renderAutosave()

    expect(result.current.saveStatus).toBe('idle')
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

      rerender()
      rerender()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(DOCUMENT_AUTOSAVE_DEBOUNCE_MS + 100)
      })

      expect(mutateAsync).toHaveBeenCalledTimes(1)
    })
  })
})
