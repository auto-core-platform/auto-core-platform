import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { viennaToday } from '@/lib/remaining-days'
import { deSales } from '@/test/de-sales'
import { SalesQuoteActions } from './SalesQuoteActions'
import { defaultQuoteValidUntil, salesOrderDisplayStatus } from './sales-quote'

const auth = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'ACCOUNTING' }))
const step = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/api/sales-quotes', () => ({
  useSalesQuoteStep: () => ({ mutateAsync: step, isPending: false }),
  fetchSalesQuotePdf: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const quote = (overrides: Partial<SalesOrder> = {}, email: string | null = 'kunde@example.com') =>
  ({
    id: 'so-1',
    order_number: 'SO-1',
    status: 'QUOTE',
    quote_valid_until: `${defaultQuoteValidUntil()}T00:00:00.000Z`,
    customer: { email },
    items: [],
    ...overrides,
  }) as unknown as SalesOrder

/** Yesterday in Vienna, as the API sends a date. */
const expired = () => {
  const day = new Date(`${viennaToday()}T00:00:00.000Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return { quote_valid_until: day.toISOString() }
}

const renderActions = (order: SalesOrder) =>
  render(
    <>
      <SalesQuoteActions order={order} />
      <EntityActionConfirmHost />
    </>,
  )

const button = (name: string) => screen.queryByRole('button', { name })
const text = deSales.orders.quote

describe('SalesQuoteActions (AUT-3370)', () => {
  beforeEach(() => {
    auth.role = 'SALES'
    step.mockReset()
    step.mockResolvedValue({ recipient: 'kunde@example.com' })
  })
  afterEach(cleanup)

  it('WHEN the quote is open THEN PDF, e-mail, convert and reject are offered', () => {
    renderActions(quote())
    for (const name of [text.pdf, text.send, text.convert, text.reject]) {
      expect(button(name)).toBeEnabled()
    }
  })

  it('WHEN the record is an order THEN no quote action is shown', () => {
    renderActions(quote({ status: 'DRAFT' }))
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('WHEN the quote was rejected THEN only the PDF is left', () => {
    renderActions(quote({ status: 'QUOTE_REJECTED' }))
    expect(button(text.pdf)).toBeEnabled()
    expect(button(text.convert)).not.toBeInTheDocument()
    expect(button(text.send)).not.toBeInTheDocument()
  })

  it('WHEN the role only reads THEN only the PDF is offered', () => {
    auth.role = 'ACCOUNTING'
    renderActions(quote())
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(button(text.pdf)).toBeInTheDocument()
  })

  it('WHEN the customer has no e-mail THEN sending is disabled and says why', () => {
    renderActions(quote({}, null))
    expect(button(text.send)).toBeDisabled()
    expect(screen.getByText(text.sendNoEmail)).toBeInTheDocument()
  })

  it('WHEN an expired quote is converted THEN it warns and accepts the expiry', async () => {
    const order = quote(expired())
    expect(salesOrderDisplayStatus(order)).toBe('QUOTE_EXPIRED')
    renderActions(order)
    expect(screen.getByText(text.sendExpired)).toBeInTheDocument()

    fireEvent.click(button(text.convert)!)
    expect(screen.getByText(text.convertExpired)).toBeInTheDocument()
    expect(step).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: text.convert }).at(-1)!)

    await waitFor(() => expect(step).toHaveBeenCalledWith({ id: 'so-1', step: 'convert', body: { acceptExpired: true } }))
  })

  it('WHEN a valid quote is converted THEN no expiry is accepted', async () => {
    renderActions(quote())
    fireEvent.click(button(text.convert)!)
    expect(screen.getByText(text.convertConfirm)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: text.convert }).at(-1)!)
    await waitFor(() => expect(step).toHaveBeenCalledWith({ id: 'so-1', step: 'convert', body: {} }))
  })
})
