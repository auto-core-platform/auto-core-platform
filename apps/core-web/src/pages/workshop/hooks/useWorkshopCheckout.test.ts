import { renderHook as renderBareHook, act, type RenderHookOptions } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useWorkshopCheckout } from './useWorkshopCheckout'
import { buildInvoiceLineDiscountUpdates } from './useWorkshopCheckout.logic'
import * as salesApi from '@/api/sales'
import * as invoicesApi from '@/api/invoices'
import { toast } from 'sonner'
import type { Invoice, WorkshopOrder } from '@/api/types'
import type { DiscountState } from './useWorkshopCalculations'
import { deWorkshop } from '@/test/de-workshop'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'

registerGermanUiForTests()

const queryClient = new QueryClient()
function renderHook<Result, Props>(callback: (props: Props) => Result, options?: RenderHookOptions<Props>) {
  return renderBareHook(callback, {
    ...options,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  })
}

const checkoutToast = deWorkshop.checkout.toast

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('@/api/sales')
vi.mock('@/api/workshop', () => ({
  useWorkshopOrderVatRates: () => ({ data: { PART: '20.00', LABOR: '20.00', FEE: '20.00' }, isError: false }),
}))
vi.mock('@/api/invoices')
vi.mock('@/api/workshop-billing-preview', () => ({
  useWorkshopBillingPreview: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
}))
// AUT-4047: needs a QueryClient and the member's permissions; its helpers and the E2E spec cover it.
vi.mock('./useOrderCostBearerView', () => ({ useOrderCostBearerView: () => null }))
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

describe('useWorkshopCheckout', () => {
  const mockCreateDraft = vi.fn()
  const mockIssueInvoice = vi.fn()
  const mockUpdateDiscount = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(salesApi.useInvoice).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof salesApi.useInvoice>)

    vi.mocked(invoicesApi.useCreateDraftInvoice).mockReturnValue({
      mutateAsync: mockCreateDraft,
      isPending: false,
    } as unknown as ReturnType<typeof invoicesApi.useCreateDraftInvoice>)

    vi.mocked(invoicesApi.useIssueInvoice).mockReturnValue({
      mutateAsync: mockIssueInvoice,
      isPending: false,
    } as unknown as ReturnType<typeof invoicesApi.useIssueInvoice>)

    vi.mocked(invoicesApi.useRegenerateDraftInvoice).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof invoicesApi.useRegenerateDraftInvoice>)

    vi.mocked(invoicesApi.useDiscardDraftInvoice).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof invoicesApi.useDiscardDraftInvoice>)

    vi.mocked(invoicesApi.useUpdateInvoiceDiscount).mockReturnValue({
      mutateAsync: mockUpdateDiscount,
      isPending: false,
    } as unknown as ReturnType<typeof invoicesApi.useUpdateInvoiceDiscount>)
  })

  describe('buildInvoiceLineDiscountUpdates', () => {
    it('returns empty array when overrides are empty', () => {
      const result = buildInvoiceLineDiscountUpdates({}, new Map(), [])
      expect(result).toEqual([])
    })

    it('maps discounts to invoice items via workshop_task_line_item_id when ids differ', () => {
      const overrides: Record<string, DiscountState> = {
        'task-1:line-1': { type: 'PERCENTAGE', value: '10' },
      }

      const rowMap = new Map([
        ['task-1:line-1', { lineItem: { id: 'line-1' } }],
      ])

      const invoiceItems = [
        {
          id: 'invoice-item-uuid',
          workshop_task_line_item_id: 'line-1',
          description: 'Part 1',
          quantity: '1',
          unit_price: '100',
          tax_rate: 21,
        },
      ] as unknown as Invoice['items']

      const updates = buildInvoiceLineDiscountUpdates(overrides, rowMap, invoiceItems)
      expect(updates).toEqual([
        {
          id: 'invoice-item-uuid',
          discountType: 'PERCENTAGE',
          discountValue: 10,
        },
      ])
    })

    it('maps line discount overrides to invoice line item updates', () => {
      const overrides: Record<string, DiscountState> = {
        'task-1:line-1': { type: 'PERCENTAGE', value: '10' },
        'task-1:line-2': { type: null, value: '' },
      }

      const rowMap = new Map([
        ['task-1:line-1', { lineItem: { id: 'line-1' } }],
        ['task-1:line-2', { lineItem: { id: 'line-2' } }],
      ])

      const invoiceItems = [
        {
          id: 'line-1',
          description: 'Part 1',
          quantity: '1',
          unit_price: '100',
          tax_rate: 21,
        },
        {
          id: 'line-2',
          description: 'Part 2',
          quantity: '1',
          unit_price: '50',
          tax_rate: 21,
        },
      ] as unknown as Invoice['items']

      const updates = buildInvoiceLineDiscountUpdates(overrides, rowMap, invoiceItems)
      expect(updates).toHaveLength(2)
      expect(updates).toContainEqual({
        id: 'line-1',
        discountType: 'PERCENTAGE',
        discountValue: 10,
      })
      expect(updates).toContainEqual({
        id: 'line-2',
        discountType: null,
        discountValue: null,
      })
    })

    it('ignores rows not found in map or invoice items', () => {
      const overrides: Record<string, DiscountState> = {
        'task-1:missing': { type: 'PERCENTAGE', value: '10' },
      }
      const updates = buildInvoiceLineDiscountUpdates(overrides, new Map(), [])
      expect(updates).toEqual([])
    })
  })

  describe('hook behavior', () => {
    const baseOrder: WorkshopOrder = {
      id: 'order-1',
      order_number: 'WO-001',
      purpose: 'CUSTOMER_REPAIR',
      status: 'COMPLETED',
      customer_id: 'c-1',
      customer: {
        id: 'c-1',
        first_name: 'Jane',
        last_name: 'Doe',
        type: 'PRIVATE',
      },
      vehicle_id: 'v-1',
      vehicle: {
        id: 'v-1',
        year: 2021,
        make: 'VW',
        model: 'Golf',
        vin: 'VIN123',
        plate: 'XYZ-1',
      },
      odometer: 50000,
      fuel_level: 50,
      tasks: [
        {
          id: 'task-1',
          title: 'Brake Service',
          status: 'DONE',
          done: true,
          lineItemsVersion: 1,
          lineItems: [
            {
              id: 'line-1',
              type: 'PART',
              itemNo: 'PADS',
              description: 'Brake pads',
              qty: 1,
              unitPrice: 80,
            },
          ],
        },
      ],
      createdAt: '2026-01-01T00:00:00Z',
    }

    it('uses checkout gross for sticky footer while checkout is open (pre-draft)', () => {
      const orderWithLabor: WorkshopOrder = {
        ...baseOrder,
        tasks: [
          {
            ...baseOrder.tasks![0],
            lineItems: [
              {
                id: 'line-labor',
                type: 'LABOR',
                itemNo: 'LAB',
                description: 'Labor',
                qty: 1,
                unitPrice: 90,
              },
            ],
          },
        ],
      }

      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: orderWithLabor }),
      )

      act(() => {
        result.current.handleCheckoutAction()
      })

      expect(result.current.checkoutGrossTotal).toBeCloseTo(108)
      expect(result.current.checkoutNetTotal).toBe(90)
    })

    it('toggles checkout open/close state', () => {
      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: baseOrder }),
      )

      expect(result.current.isCheckoutOpen).toBe(false)

      act(() => {
        result.current.handleCheckoutAction()
      })
      expect(result.current.isCheckoutOpen).toBe(true)

      act(() => {
        result.current.closeCheckout()
      })
      expect(result.current.isCheckoutOpen).toBe(false)
    })

    it('navigates to invoice when order is invoiced with linked invoice', () => {
      const invoicedOrder: WorkshopOrder = {
        ...baseOrder,
        status: 'INVOICED',
        invoice: { id: 'inv-123' },
      }

      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: invoicedOrder }),
      )

      act(() => {
        result.current.handleCheckoutAction()
      })

      expect(mockNavigate).toHaveBeenCalledWith('/sales/invoices/inv-123')
    })

    it('handles task discount value changes and sets nested line discounts', () => {
      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: baseOrder }),
      )

      act(() => {
        result.current.handleTaskDiscountValueChange('task-1', '15')
      })

      expect(result.current.taskDiscountOverrides['task-1']).toBe('15')
      expect(result.current.lineDiscountOverrides['task-1:line-1']).toEqual({
        type: 'PERCENTAGE',
        value: '15',
      })
    })

    it('handles line discount type and value changes', () => {
      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: baseOrder }),
      )

      act(() => {
        result.current.handleLineDiscountTypeChange(
          'task-1:line-1',
          'PERCENTAGE',
        )
        result.current.handleLineDiscountValueChange('task-1:line-1', '20')
      })

      expect(result.current.lineDiscountOverrides['task-1:line-1']).toEqual({
        type: 'PERCENTAGE',
        value: '20',
      })

      act(() => {
        result.current.handleLineDiscountTypeChange('task-1:line-1', 'NONE')
      })

      expect(result.current.lineDiscountOverrides['task-1:line-1']).toEqual({
        type: null,
        value: '',
      })
    })

    it.each([
      ['de', 'Rechnungsentwurf erstellt (RE-D-1042)'],
      ['en', 'Draft invoice created (RE-D-1042)'],
    ] as const)('shows the product draft number rather than a UUID in the %s create toast', async (language, message) => {
      await changeUiLanguage(language)
      const invoiceId = '70aa2593-fe13-493b-bb44-632d4fbf8b8b'
      mockCreateDraft.mockResolvedValueOnce({
        id: invoiceId,
        invoice_number: null,
        draft_number: 'RE-D-1042',
      })

      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: baseOrder }),
      )

      await act(async () => {
        await result.current.handleCreateDraftInCheckout()
      })

      expect(mockCreateDraft).toHaveBeenCalledWith('order-1')
      expect(result.current.activeInvoiceId).toBe(invoiceId)
      expect(toast.success).toHaveBeenCalledWith(message)
      expect(vi.mocked(toast.success).mock.calls[0][0]).not.toContain(invoiceId)
    })

    it('issues invoice and persists line discount overrides', async () => {
      const linkedOrder: WorkshopOrder = {
        ...baseOrder,
        invoice: { id: 'inv-draft-1' },
      }

      vi.mocked(salesApi.useInvoice).mockReturnValue({
        data: {
          id: 'inv-draft-1',
          status: 'DRAFT',
          invoice_number: 'INV-DRAFT',
          items: [
            {
              id: 'line-1',
              source_type: 'WORKSHOP_LINE_ITEM',
              source_id: 'line-1',
              name: 'Pads',
              quantity: 1,
              unit_price: 80,
              subtotal: 80,
              total: 80,
            },
          ],
        },
        isLoading: false,
      } as unknown as ReturnType<typeof salesApi.useInvoice>)

      mockIssueInvoice.mockResolvedValueOnce({
        id: 'inv-draft-1',
        invoice_number: 'INV-FINAL',
      })

      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: linkedOrder }),
      )

      act(() => {
        result.current.handleLineDiscountTypeChange(
          'task-1:line-1',
          'PERCENTAGE',
        )
      })
      act(() => {
        result.current.handleLineDiscountValueChange('task-1:line-1', '10')
      })

      await act(async () => {
        await result.current.handleIssueInvoiceInCheckout()
      })

      expect(mockUpdateDiscount).toHaveBeenCalledWith({
        invoiceId: 'inv-draft-1',
        payload: {
          lineItems: [
            {
              id: 'line-1',
              discountType: 'PERCENTAGE',
              discountValue: 10,
            },
          ],
        },
      })
      expect(mockIssueInvoice).toHaveBeenCalledWith('inv-draft-1')
      expect(toast.success).toHaveBeenCalledWith(
        checkoutToast.invoiceIssued.replace('{{number}}', 'INV-FINAL'),
      )
    })

    it('issues a blocked customer invoice with the owner override', async () => {
      const linkedOrder: WorkshopOrder = {
        ...baseOrder,
        invoice: { id: 'inv-draft-1' },
      }
      vi.mocked(salesApi.useInvoice).mockReturnValue({
        data: { id: 'inv-draft-1', status: 'DRAFT', invoice_number: 'INV-DRAFT', items: [] },
        isLoading: false,
      } as unknown as ReturnType<typeof salesApi.useInvoice>)
      mockIssueInvoice.mockResolvedValueOnce({ id: 'inv-draft-1', invoice_number: 'INV-FINAL' })

      const { result } = renderHook(() => useWorkshopCheckout({ order: linkedOrder }))
      await act(async () => {
        await result.current.handleIssueInvoiceInCheckout({
          overrideCustomerBlock: true,
          blockOverrideReason: 'Anzahlung eingegangen',
        })
      })

      expect(mockIssueInvoice).toHaveBeenCalledWith({
        invoiceId: 'inv-draft-1',
        overrideCustomerBlock: true,
        blockOverrideReason: 'Anzahlung eingegangen',
      })
    })

    it('forgets the override when the customer changes and after the invoice is issued', async () => {
      const linkedOrder = {
        ...baseOrder,
        invoice: { id: 'inv-draft-1' },
        customer: { id: 'cust-1' },
      } as WorkshopOrder
      vi.mocked(salesApi.useInvoice).mockReturnValue({
        data: { id: 'inv-draft-1', status: 'DRAFT', invoice_number: 'INV-DRAFT', items: [] },
        isLoading: false,
      } as unknown as ReturnType<typeof salesApi.useInvoice>)
      mockIssueInvoice.mockResolvedValue({ id: 'inv-draft-1', invoice_number: 'INV-FINAL' })

      const { result, rerender } = renderHook(
        ({ order }: { order: WorkshopOrder }) => useWorkshopCheckout({ order }),
        { initialProps: { order: linkedOrder } },
      )
      const reason = { overrideCustomerBlock: true as const, blockOverrideReason: 'Barzahlung' }
      act(() => {
        result.current.footerProps.onIssueOverrideChange?.(reason)
      })
      await act(async () => {
        await result.current.handleIssueInvoiceInCheckout()
      })
      expect(mockIssueInvoice).toHaveBeenLastCalledWith({ invoiceId: 'inv-draft-1', ...reason })

      await act(async () => {
        await result.current.handleIssueInvoiceInCheckout()
      })
      expect(mockIssueInvoice).toHaveBeenLastCalledWith('inv-draft-1')

      act(() => {
        result.current.footerProps.onIssueOverrideChange?.(reason)
      })
      rerender({ order: { ...linkedOrder, customer: { id: 'cust-2' } } as WorkshopOrder })
      await act(async () => {
        await result.current.handleIssueInvoiceInCheckout()
      })
      expect(mockIssueInvoice).toHaveBeenLastCalledWith('inv-draft-1')
    })

    it('closes checkout and calls onReopenTask when reopen requested', () => {
      const reopenSpy = vi.fn()
      const { result } = renderHook(() =>
        useWorkshopCheckout({ order: baseOrder, onReopenTask: reopenSpy }),
      )

      act(() => {
        result.current.handleCheckoutAction()
      })
      expect(result.current.isCheckoutOpen).toBe(true)

      act(() => {
        result.current.handleReopenTask('task-1')
      })
      expect(result.current.isCheckoutOpen).toBe(false)
      expect(reopenSpy).toHaveBeenCalledWith('task-1')
    })

  describe('invoice discount and final price (AUT-4064)', () => {
    const draft = (over: Record<string, unknown> = {}) => ({
      id: 'inv-draft-1',
      status: 'DRAFT',
      items: [],
      total_net: '250.00',
      total_tax: '50.00',
      total_gross: '300.00',
      ...over,
    })
    const linkedOrder = { ...baseOrder, invoice: { id: 'inv-draft-1' } } as WorkshopOrder

    const checkoutWithDraft = (over?: Record<string, unknown>) => {
      vi.mocked(salesApi.useInvoice).mockReturnValue({
        data: draft(over),
        isLoading: false,
      } as unknown as ReturnType<typeof salesApi.useInvoice>)
      return renderHook(() => useWorkshopCheckout({ order: linkedOrder }))
    }

    it.each([
      { saved: true, opens: true },
      { saved: false, opens: false },
    ])('issuing waits for the running discount save (saved: $saved)', async ({ saved, opens }) => {
      let finish!: () => void
      mockUpdateDiscount.mockReturnValue(
        new Promise<void>((resolve, reject) => {
          finish = () => (saved ? resolve() : reject(new Error('refused')))
        }),
      )
      const { result } = checkoutWithDraft()

      let asked!: Promise<void>
      await act(async () => {
        void result.current.footerProps.onSaveInvoiceDiscount?.({ targetGross: 300 })
      })
      await act(async () => {
        asked = Promise.resolve(result.current.requestIssueInvoice())
      })
      expect(result.current.issueDialogProps.open).toBe(false)

      await act(async () => {
        finish()
        await asked
      })
      expect(mockUpdateDiscount).toHaveBeenCalledWith({ invoiceId: 'inv-draft-1', payload: { targetGross: 300 } })
      expect(result.current.issueDialogProps.open).toBe(opens)
    })

    it('blocks issuing while a total discount or final price entry is refused', () => {
      const { result } = checkoutWithDraft()

      act(() => result.current.footerProps.onInvoiceDiscountInvalid?.(true))
      expect(result.current.invalidDiscount).toBe(true)
      expect(result.current.footerProps.issueBlocked).toBe('invalidDiscount')

      act(() => result.current.footerProps.onInvoiceDiscountInvalid?.(false))
      expect(result.current.invalidDiscount).toBe(false)
    })

    it('keeps the server totals after a line discount was saved on a draft with an invoice discount', () => {
      const item = {
        id: 'i1',
        workshop_task_line_item_id: 'line-1',
        quantity: '1',
        unit_price: '500',
        tax_rate: '20',
        line_discount_type: null,
        line_discount_value: null,
      }
      const { result } = checkoutWithDraft({ items: [item], global_discount_type: 'FLAT_AMOUNT' })

      act(() => result.current.handleLineDiscountValueChange('task-1:line-1', ''))

      expect(result.current.checkoutGrossTotal).toBe(300)
      expect(result.current.checkoutDiscountTotal).toBe(250)
    })
  })
  })
})
