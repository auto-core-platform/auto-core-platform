import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as laborApi from '@/api/labor'
import * as searchApi from '@/api/search'
import * as standardFeesApi from '@/api/standard-fees'
import * as workshopApi from '@/api/workshop'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { deCommon } from '@/test/de-common'
import { deWorkshop } from '@/test/de-workshop'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { TaskLineItemEditorOnPage } from '@/test/task-line-editor-on-page'

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')

const tle = deWorkshop.taskLineEditor
const PADS = { type: 'part' as const, id: 'part-1', title: 'Bremsbeläge vorne', subtitle: 'BP-1026-HEL', href: '/inventory/part-1/ledger', score: 0.3, fuzzy: true }

function searchAnswers(parts: unknown[], hits: typeof PADS[]) {
  vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor: [], parts }, isFetching: false } as never)
  return vi.spyOn(searchApi, 'fetchSearchGroups').mockImplementation(async function* () {
    yield { type: 'part', results: hits } as never
  })
}

function typeText(value: string) {
  renderWithQueryClient(<TaskLineItemEditorOnPage workshopOrderId="wo-1" taskId="task-1" lineItems={[]} readOnly={false} onLineItemsChange={vi.fn()} />)
  const field = screen.getByLabelText<HTMLInputElement>(tle.searchPlaceholder)
  fireEvent.change(field, { target: { value } })
  return field
}

describe('order line entry "Meinten Sie" (AUT-4055)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    vi.clearAllMocks()
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('WHEN a mistyped part finds nothing THEN the similar part is offered and a click searches for it', async () => {
    const stream = searchAnswers([], [PADS])

    const field = typeText('Bremsbelege')
    expect(await screen.findByTestId('list-suggestions')).toHaveTextContent(deCommon.dataTable.didYouMean)
    expect(stream).toHaveBeenCalledWith('Bremsbelege', ['part'], expect.anything())

    fireEvent.click(screen.getByRole('button', { name: PADS.title }))
    expect(field).toHaveValue(PADS.title)
    expect(field).toHaveFocus()
  })

  it('WHEN the search has a part THEN nothing is suggested', async () => {
    const stream = searchAnswers(
      [{ id: 'p', catalogItemId: 'p', supplierPartNumber: 'BP-1026-HEL', oemNumber: null, description: 'Bremsbeläge vorne', brand: null, quantityOnHand: 1, binLocation: null, costPrice: null, retailPrice: 10 }],
      [PADS],
    )

    typeText('bp1026')
    expect(await screen.findByRole('option', { name: /BP-1026-HEL/ })).toBeInTheDocument()

    expect(screen.queryByTestId('list-suggestions')).not.toBeInTheDocument()
    expect(stream).not.toHaveBeenCalled()
  })

  it('WHEN nothing is similar THEN only the free-text choices stay', async () => {
    searchAnswers([], [])

    typeText('Zahnriemen')

    expect(await screen.findByText(tle.noResults)).toBeInTheDocument()
    expect(screen.queryByTestId('list-suggestions')).not.toBeInTheDocument()
  })
})
