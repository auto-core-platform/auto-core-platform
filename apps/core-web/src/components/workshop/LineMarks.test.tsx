import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as authApi from '@/api/auth-session'
import * as financeApi from '@/api/useFinance'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import { fetchWithAuth } from '@/api/client'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { TaskLineItemEditorOnPage } from '@/test/task-line-editor-on-page'
import type { TaskLineItem } from './TaskLineItemEditor'

vi.mock('@/api/auth-session')
vi.mock('@/api/useFinance')
vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')
vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const tle = deWorkshop.taskLineEditor
const part: TaskLineItem = { id: 'line-1', type: 'PART', itemNo: 'BF-1', description: 'Bremsflüssigkeit', qty: 1, unitPrice: 0 }
const named = (text: string) => text.replace('{{name}}', part.description)
const fetchMock = vi.mocked(fetchWithAuth)

function renderLine(line: Partial<TaskLineItem> = {}, readOnly = false) {
  renderWithQueryClient(
    <TaskLineItemEditorOnPage
      workshopOrderId="wo-1"
      taskId="task-1"
      taskCostBearer="CUSTOMER"
      lineItems={[{ ...part, ...line }]}
      readOnly={readOnly}
      onLineItemsChange={vi.fn()}
    />,
  )
}

const amount = () => screen.getByTestId('line-net-line-1').textContent
const requested = () => fetchMock.mock.calls.map(([url, init]) => [String(url), init?.body])
const lineUrl = '/api/workshop/orders/wo-1/tasks/task-1/line-items/line-1'

beforeEach(async () => {
  await initI18n()
  await changeUiLanguage('de')
  vi.clearAllMocks()
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: 'wo-1', tasks: [] })))
  vi.mocked(authApi.useAuthSession).mockReturnValue({ data: { activeRole: 'OWNER' } } as ReturnType<typeof authApi.useAuthSession>)
  vi.mocked(financeApi.useFinanceSettings).mockReturnValue({ data: {} } as ReturnType<typeof financeApi.useFinanceSettings>)
  vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor: [], parts: [] }, isFetching: false } as never)
  vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
  vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
})

afterEach(cleanup)

describe('free of charge on a line (AUT-4775)', () => {
  it('WHEN "Kostenlos" is chosen from the line menu THEN the line is marked on the server', async () => {
    renderLine()
    expect(screen.getByText(tle.noPrice)).toBeInTheDocument()

    await chooseFromMoreMenu(named(tle.lineMenu), tle.markFree)

    await waitFor(() => expect(requested()).toContainEqual([`${lineUrl}/free-of-charge`, '{"freeOfCharge":true}']))
  })

  it('WHEN a line is free THEN it says "kostenlos" instead of an amount and the mark can be removed', async () => {
    renderLine({ isFreeOfCharge: true })
    expect(amount()).toBe(tle.lineFree)
    expect(screen.queryByText(tle.noPrice)).not.toBeInTheDocument()

    await chooseFromMoreMenu(named(tle.lineMenu), tle.removeFree)

    await waitFor(() => expect(requested()).toContainEqual([`${lineUrl}/free-of-charge`, '{"freeOfCharge":false}']))
  })

  it('WHEN the line is a fee THEN the menu does not offer "Kostenlos"', () => {
    renderLine({ type: 'FEE' })
    openMoreMenu(named(tle.lineMenu))
    expect(screen.getByRole('menuitem', { name: tle.removeLine })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: tle.markFree })).not.toBeInTheDocument()
  })
})

describe('fitment check on a line (AUT-4775)', () => {
  const note = 'ab Fahrgestellnummer 123'
  const button = () => screen.queryByRole('button', { name: named(tle.confirmFitmentAria) })

  it('WHEN a line has a fitment note THEN it shows the note and "Passung geprüft" stores the check', async () => {
    renderLine({ unitPrice: 20, fitmentNotes: note })
    expect(screen.getByText(tle.fitmentNote.replace('{{note}}', note))).toBeInTheDocument()

    fireEvent.click(button()!)

    await waitFor(() => expect(requested()).toContainEqual([`${lineUrl}/fitment-check`, '{"itemNo":"BF-1"}']))
  })

  it('WHEN the fitment was confirmed THEN the note stays with the date and without the button', () => {
    renderLine({ unitPrice: 20, fitmentNotes: note, fitmentConfirmedAt: '2026-05-04T10:00:00.000Z' })
    expect(screen.getByText(tle.fitmentNote.replace('{{note}}', note))).toBeInTheDocument()
    expect(screen.getByText(/Geprüft am 04\.05\.2026/)).toBeInTheDocument()
    expect(button()).not.toBeInTheDocument()
  })

  it('WHEN a fee keeps its reason in the note column THEN there is no fitment note and no check', () => {
    renderLine({ type: 'FEE', unitPrice: 20, fitmentNotes: 'Tankdifferenz' })
    expect(screen.queryByText(tle.fitmentNote.replace('{{note}}', 'Tankdifferenz'))).not.toBeInTheDocument()
    expect(button()).not.toBeInTheDocument()
  })

  it('WHEN the order is read-only THEN the note is shown without the button', () => {
    renderLine({ unitPrice: 20, fitmentNotes: note }, true)
    expect(screen.getByText(tle.fitmentNote.replace('{{note}}', note))).toBeInTheDocument()
    expect(button()).not.toBeInTheDocument()
  })
})
