import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as financeApi from '@/api/useFinance'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import type { CostBearer } from '@/api/types'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { buildApiLineItemsPayload } from '@/pages/workshop/hooks/useWorkshopTaskLineItems'
import { deWorkshop } from '@/test/de-workshop'
import { chooseFromMoreMenu } from '@/test/more-menu'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { TaskLineItemEditorOnPage } from '@/test/task-line-editor-on-page'
import { mergeLineItem } from './task-line-item-edits'
import type { TaskLineItem } from './TaskLineItemEditor'

const authRole = vi.hoisted(() => ({ role: 'ADMIN' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/useFinance')
vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')
vi.mock('./useOnOrderPartLineRemoval', () => ({
  useOnOrderPartLineRemoval: () => ({
    remove: (_lineId: string, proceed: () => void) => proceed(),
    dialog: { parts: [], wish: 'CANCEL', onWishChange: () => {}, onClose: () => {}, onConfirm: () => {} },
  }),
}))

const tle = deWorkshop.taskLineEditor
const oil: TaskLineItem = { id: 'line-1', type: 'PART', itemNo: 'OIL-1', description: 'Motoröl', qty: 1, unitPrice: 100 }
const named = (text: string) => text.replace('{{name}}', oil.description)
const plain = (text: string | null | undefined) => text?.replace(/\s/g, ' ')

async function openDetails(options: { line?: Partial<TaskLineItem>; taskBearer?: CostBearer; readOnly?: boolean } = {}) {
  const onChange = vi.fn<(items: TaskLineItem[]) => void>()
  renderWithQueryClient(
    <TaskLineItemEditorOnPage
      workshopOrderId="wo-1"
      taskId="task-1"
      taskCostBearer={options.taskBearer ?? 'CUSTOMER'}
      lineItems={[{ ...oil, ...options.line }]}
      readOnly={options.readOnly ?? false}
      onLineItemsChange={onChange}
    />,
  )
  await chooseFromMoreMenu(named(tle.lineMenu), tle.showDetails)
  return onChange
}

const bearerSelect = () => screen.findByRole('combobox', { name: named(tle.bearer.aria) })
const shareField = () => screen.findByRole('textbox', { name: named(tle.bearer.shareAria) })
const type = (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } })
  fireEvent.blur(field)
}

function splitInvoicing(enabled: boolean) {
  vi.mocked(financeApi.useFinanceSettings).mockReturnValue({
    data: { split_invoicing_enabled: enabled },
  } as ReturnType<typeof financeApi.useFinanceSettings>)
}

describe('cost bearer per line (AUT-4062)', () => {
  beforeEach(async () => {
    await initI18n()
    vi.clearAllMocks()
    authRole.role = 'ADMIN'
    splitInvoicing(true)
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor: [], parts: [] }, isFetching: false } as never)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
  })

  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
  })

  it('takes the task bearer by default and saves another one for the line', async () => {
    const onChange = await openDetails({ taskBearer: 'WARRANTY' })
    const select = await bearerSelect()
    expect(select).toHaveValue('WARRANTY')

    fireEvent.change(select, { target: { value: 'CUSTOMER' } })

    const [items] = onChange.mock.lastCall!
    expect(items[0]).toMatchObject({ costBearer: 'CUSTOMER', customerSharePct: null })
    expect(buildApiLineItemsPayload(items)[0]).toMatchObject({ id: 'line-1', costBearer: 'CUSTOMER', customerSharePct: null })
  })

  it('goes back to following the task when the task bearer is picked again', async () => {
    const onChange = await openDetails({ line: { costBearer: 'WARRANTY' } })

    fireEvent.change(await bearerSelect(), { target: { value: 'CUSTOMER' } })

    expect(onChange.mock.lastCall![0][0]).toMatchObject({ costBearer: null })
  })

  it('shows both amounts while the customer share is typed and saves it as goodwill', async () => {
    const onChange = await openDetails({ line: { costBearer: 'GOODWILL' } })
    const field = await shareField()

    fireEvent.change(field, { target: { value: '50' } })

    expect(plain(screen.getByTestId('line-split-line-1').textContent)).toBe('Kunde € 50,00 · Kulanz € 50,00 netto')
    fireEvent.blur(field)
    expect(buildApiLineItemsPayload(onChange.mock.lastCall![0])[0]).toMatchObject({
      costBearer: 'GOODWILL',
      customerSharePct: 50,
    })
  })

  it('names the goodwill bearer on a line that only inherits it, so the share is kept', async () => {
    const onChange = await openDetails({ taskBearer: 'GOODWILL' })

    type(await shareField(), '25')

    expect(onChange.mock.lastCall![0][0]).toMatchObject({ costBearer: 'GOODWILL', customerSharePct: 25 })
  })

  it('bills a share of a warranty line as goodwill and says so', async () => {
    const onChange = await openDetails({ taskBearer: 'WARRANTY' })
    expect(await screen.findByText(tle.bearer.asGoodwill)).toBeInTheDocument()

    type(await shareField(), '12,5')

    expect(onChange.mock.lastCall![0][0]).toMatchObject({ costBearer: 'GOODWILL', customerSharePct: 12.5 })
  })

  it.each(['101', '-1', 'halb'])('refuses %s at the field and saves nothing', async (value) => {
    const onChange = await openDetails({ line: { costBearer: 'GOODWILL' } })
    const field = await shareField()

    type(field, value)

    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(tle.bearer.shareError)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('offers no share field while the customer pays', async () => {
    await openDetails()
    await bearerSelect()

    expect(screen.queryByRole('textbox', { name: named(tle.bearer.shareAria) })).not.toBeInTheDocument()
  })

  it('marks a line with its own bearer and share under the description', async () => {
    await openDetails({ line: { costBearer: 'GOODWILL', customerSharePct: 50 } })

    expect(plain(screen.getByTestId('line-bearer-line-1').textContent)).toBe('Kulanz · Kunde 50 %')
  })

  it('explains a switched-off split and links to the setting', async () => {
    splitInvoicing(false)
    await openDetails()

    expect(await screen.findByText(tle.bearer.off)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: tle.bearer.settings })).toHaveAttribute('href', '/settings/finance')
    expect(screen.queryByRole('combobox', { name: named(tle.bearer.aria) })).not.toBeInTheDocument()
  })

  it('says who can switch the split on to a role that may not', async () => {
    splitInvoicing(false)
    authRole.role = 'SALES'
    await openDetails()

    expect(await screen.findByText(tle.bearer.ownerOnly)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: tle.bearer.settings })).not.toBeInTheDocument()
  })

  it('offers nothing on a locked order', async () => {
    await openDetails({ readOnly: true })

    expect(screen.queryByRole('combobox', { name: named(tle.bearer.aria) })).not.toBeInTheDocument()
  })

  it('shows the control in English', async () => {
    await changeUiLanguage('en')
    renderWithQueryClient(
      <TaskLineItemEditorOnPage
        workshopOrderId="wo-1"
        taskId="task-1"
        taskCostBearer="GOODWILL"
        lineItems={[oil]}
        readOnly={false}
        onLineItemsChange={vi.fn()}
      />,
    )
    await chooseFromMoreMenu('More for Motoröl', 'Show details')

    expect(await screen.findByRole('textbox', { name: 'Customer pays % Motoröl' })).toBeInTheDocument()
  })

  it('sends no payer fields for a line whose payer was not touched', () => {
    const [payload] = buildApiLineItemsPayload([{ ...oil, costBearer: 'WARRANTY', customerSharePct: null }])

    expect(payload).not.toHaveProperty('costBearer')
    expect(payload).not.toHaveProperty('customerSharePct')
  })

  it('does not merge a new part into a shared line', () => {
    const shared: TaskLineItem = { ...oil, costBearer: 'GOODWILL', customerSharePct: 50 }

    const { items } = mergeLineItem([shared], { ...oil, id: 'line-2' }, 'GOODWILL')

    expect(items).toHaveLength(2)
  })
})
