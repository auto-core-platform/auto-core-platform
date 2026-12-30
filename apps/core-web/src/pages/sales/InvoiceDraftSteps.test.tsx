import { useEffect } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import { openMoreMenu } from '@/test/more-menu'
import { findPageStep, runPageStep } from '@/test/page-steps'
import { useInvoiceDraftSteps, type InvoiceDraftStepState } from './use-invoice-draft-steps'

const discarding = vi.hoisted(() => ({ discard: vi.fn(), isPending: false, onDiscarded: () => {} }))
vi.mock('./useDiscardSalesDraft', () => ({
  useDiscardSalesDraft: (onDiscarded: () => void) => {
    discarding.onDiscarded = onDiscarded
    return discarding
  },
}))
let role: Parameters<typeof accessForRole>[0]
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const { invoiceFinalize: ISSUE, invoicePreview: PREVIEW, invoiceDiscardDraft: DISCARD } = ENTITY_ACTION_IDS
const DRAFT = { id: 'inv-1', status: 'DRAFT', draft_number: 'RE-D-14', sales_order_id: 'so-1' } as Invoice
const REASON = deSales.invoices.draft.blockReason.quantity.replace('{{position}}', '1')

let palette: string[] = []
function Palette() {
  const actions = useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })
  useEffect(() => {
    palette = actions.map(({ id }) => id)
  })
  return null
}

const state = (overrides: Partial<InvoiceDraftStepState> = {}): InvoiceDraftStepState => ({
  reason: null, unknown: false, isIssuing: false, isPreviewBusy: false,
  onIssue: vi.fn(), onPreview: vi.fn(), onBeforeDiscard: vi.fn(),
  ...overrides,
})

function Page({ invoice, steps }: { invoice: Invoice; steps: InvoiceDraftStepState }) {
  const actions = useInvoiceDraftSteps(invoice, steps)
  return <RecordPage back={{ to: '/', label: 'Zurück' }} title="RE-D-14" actions={actions} totals={{ net: { id: 'net', label: 'Netto', text: '1' } }}>x</RecordPage>
}

const page = (overrides: Partial<InvoiceDraftStepState> = {}, invoice: Partial<Invoice> = {}) => (
  <MemoryRouter initialEntries={['/draft']}>
    <Routes>
      <Route path="/draft" element={<Page invoice={{ ...DRAFT, ...invoice }} steps={state(overrides)} />} />
      <Route path="/sales-orders/so-1" element={<p>the order</p>} />
      <Route path="/sales/invoices" element={<p>the list</p>} />
    </Routes>
    <EntityActionConfirmHost />
    <Palette />
  </MemoryRouter>
)

const inBar = (id: string) => screen.getByTestId('document-totals').querySelector<HTMLElement>(`[data-action-id="${id}"]`)

beforeEach(() => {
  role = 'SALES'
  palette = []
  discarding.discard.mockReset()
  discarding.isPending = false
})
afterEach(() => vi.unstubAllGlobals())

describe('issuing', () => {
  it('WHEN the draft is ready THEN the main button hands the click to the page', async () => {
    const onIssue = vi.fn()
    render(page({ onIssue }))
    const button = within(screen.getByTestId('page-main-action')).getByRole('button', { name: deSales.invoices.draft.finalize })
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.click(button)
    expect(onIssue).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(palette).toEqual(expect.arrayContaining([ISSUE, PREVIEW, DISCARD])))
  })

  it('WHEN something blocks it THEN the reason stands below the button until it is gone (AUT-2379)', async () => {
    const { rerender } = render(page({ reason: REASON }))
    expect(inBar(ISSUE)).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(REASON)
    expect(inBar(ISSUE)).toHaveAccessibleDescription(REASON)
    await waitFor(() => expect(palette).toContain(PREVIEW))
    expect(palette).not.toContain(ISSUE)

    rerender(page())
    expect(inBar(ISSUE)).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })

  it('WHEN the draft is being issued THEN the button is busy', () => {
    render(page({ isIssuing: true }))
    expect(inBar(ISSUE)).toBeDisabled()
    expect(inBar(ISSUE)).toHaveAttribute('aria-busy', 'true')
    expect(inBar(ISSUE)!.querySelector('.animate-spin')).not.toBeNull()
  })

  it('WHEN the order still loads THEN the button waits without a reason, and Ctrl+K leaves the step out', async () => {
    render(page({ unknown: true }))
    expect(inBar(ISSUE)).toBeDisabled()
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    await waitFor(() => expect(palette).toContain(PREVIEW))
    expect(palette).not.toContain(ISSUE)
  })
})

describe('the preview (AUT-3336)', () => {
  it('WHEN issuing is blocked THEN the preview beside it still opens', () => {
    const onPreview = vi.fn()
    render(page({ onPreview, reason: REASON }))
    expect(inBar(PREVIEW)).toHaveAccessibleName(deSales.invoices.detail.preview)
    fireEvent.click(inBar(PREVIEW)!)
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('WHEN the draft is being saved for it THEN it is busy', () => {
    render(page({ isPreviewBusy: true }))
    expect(inBar(PREVIEW)).toBeDisabled()
    expect(inBar(PREVIEW)).toHaveAttribute('aria-busy', 'true')
  })

  it('WHEN the page is on a phone THEN the preview is in "⋯"', async () => {
    vi.stubGlobal('innerWidth', 390)
    const onPreview = vi.fn()
    render(page({ onPreview }))
    expect(inBar(ISSUE)).toBeInTheDocument()
    expect(inBar(PREVIEW)).toBeNull()
    await runPageStep(PREVIEW)
    await waitFor(() => expect(onPreview).toHaveBeenCalledTimes(1))
  })
})

describe('discarding (AUT-3316)', () => {
  it('WHEN it is chosen in "⋯" THEN it asks first, and only then drops the waiting save and discards', async () => {
    const onBeforeDiscard = vi.fn()
    render(page({ onBeforeDiscard }))
    openMoreMenu(deCommon.peek.moreActions)
    const entry = await screen.findByRole('menuitem', { name: deSales.invoices.draft.discard })
    expect(entry).toHaveClass('text-destructive')
    fireEvent.click(entry)

    const dialog = await screen.findByRole('alertdialog')
    expect(discarding.discard).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.invoices.draft.discard }))
    expect(discarding.discard).toHaveBeenCalledWith(expect.objectContaining({ id: 'inv-1' }))
    expect(onBeforeDiscard).toHaveBeenCalledTimes(1)
    expect(onBeforeDiscard.mock.invocationCallOrder[0]).toBeLessThan(discarding.discard.mock.invocationCallOrder[0])
  })

  it.each([
    ['came from an order', {}, 'the order'],
    ['is a free invoice', { sales_order: { order_number: 'FREE-1', invoice_only: true } as Invoice['sales_order'] }, 'the list'],
  ])('WHEN the discarded draft %s THEN the page goes on to where it belongs (AUT-3333)', async (_case, invoice, target) => {
    render(page({}, invoice))
    discarding.onDiscarded()
    expect(await screen.findByText(target)).toBeInTheDocument()
  })

  it('WHEN it runs THEN it cannot be started again', async () => {
    discarding.isPending = true
    render(page())
    expect(await findPageStep(DISCARD)).toHaveAttribute('aria-disabled', 'true')
    expect(palette).not.toContain(DISCARD)
  })
})

it.each([
  ['a role that only reads', 'ACCOUNTING', {}, [PREVIEW]],
  ['a role without invoices', 'TECH', {}, []],
  ['an issued invoice', 'SALES', { status: 'FINALIZED', invoice_number: 'RE-1' }, [PREVIEW]],
] as const)('WHEN it is %s THEN only these steps are offered: %#', async (_case, asRole, invoice, offered) => {
  role = asRole
  render(page({}, invoice as Partial<Invoice>))
  const found: string[] = []
  for (const id of [ISSUE, PREVIEW, DISCARD]) if (await findPageStep(id)) found.push(id)
  expect(found).toEqual(offered)
})
