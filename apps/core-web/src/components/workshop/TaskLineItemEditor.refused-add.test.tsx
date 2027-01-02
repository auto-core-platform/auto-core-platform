import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { LineEntriesProvider } from './LineEntriesProvider'
import { TaskLineItemEditor } from './TaskLineItemEditor'

const tle = deWorkshop.taskLineEditor

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')

/** Adds "Ölwechsel" as free text with 1,2 and 96,00; the save answers `saved`. */
async function addFreeTextLine(saved: boolean | Promise<boolean>) {
  const updateLines = vi.fn(() => Promise.resolve(saved))
  renderWithQueryClient(
    <LineEntriesProvider workshopOrderId="wo-1" tasks={[{ id: 'task-1' }]} isLocked={() => false} updateLines={updateLines} showScans={() => undefined}>
      <MemoryRouter>
        <TaskLineItemEditor workshopOrderId="wo-1" taskId="task-1" lineItems={[]} readOnly={false} onLineItemsChange={vi.fn()} />
      </MemoryRouter>
    </LineEntriesProvider>,
  )
  fireEvent.change(screen.getByLabelText(tle.searchPlaceholder), { target: { value: 'Ölwechsel' } })
  act(() => {
    vi.advanceTimersByTime(300)
  })
  fireEvent.click(screen.getByText('„Ölwechsel“ als Teil hinzufügen'))
  fireEvent.change(screen.getByLabelText(tle.newQtyAria), { target: { value: '1,2' } })
  fireEvent.change(screen.getByLabelText(tle.newPriceAria), { target: { value: '96' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: tle.add }))
  })
  expect(updateLines).toHaveBeenCalledTimes(1)
}

describe('TaskLineItemEditor refused new position (AUT-4067)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    vi.useFakeTimers()
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({
      data: { labor: [], parts: [] },
      isFetching: false,
    } as unknown as ReturnType<typeof workshopApi.useCatalogSearch>)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as unknown as ReturnType<typeof laborApi.useLaborOperation>)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as unknown as ReturnType<typeof standardFeesApi.useAvailableStandardFees>)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('keeps a refused new position in the entry field with quantity and price', async () => {
    await addFreeTextLine(false)

    expect(screen.getByLabelText(tle.searchPlaceholder)).toHaveValue('Ölwechsel')
    expect(screen.getByLabelText(tle.newQtyAria)).toHaveValue('1,2')
    expect(screen.getByLabelText(tle.newPriceAria)).toHaveValue('96')
  })

  it('does not take the focus from another field when the refusal arrives', async () => {
    let refuse!: (saved: boolean) => void
    const elsewhere = document.body.appendChild(document.createElement('input'))
    await addFreeTextLine(new Promise<boolean>((resolve) => (refuse = resolve)))
    act(() => {
      vi.advanceTimersByTime(50)
    })
    elsewhere.focus()

    await act(async () => refuse(false))
    act(() => {
      vi.advanceTimersByTime(50)
    })

    expect(screen.getByLabelText(tle.newPriceAria)).toHaveValue('96')
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('leaves the entry field empty after a saved position', async () => {
    await addFreeTextLine(true)

    expect(screen.getByLabelText(tle.searchPlaceholder)).toHaveValue('')
    expect(screen.queryByLabelText(tle.newQtyAria)).toBeNull()
  })
})
