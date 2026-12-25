import { useEffect } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { CheckInConflictDialogHost, CONFLICT_LOAD_LIMIT_MS } from './CheckInConflictDialogHost'
import { useCheckInConflict } from './useCheckInConflict'
import type { LocalCheckInDraft } from './check-in-draft-sync'

const { load } = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/api/workshop-check-in', () => ({
  fetchWorkshopCheckInRecord: load,
  workshopCheckInKeys: { record: (id: string) => ['check-in', id] },
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const record = {
  id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 99, odometer: 89000, fuel_level: 60,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [],
} as unknown as WorkshopCheckIn
const text = deWorkshop.checkIn.offline.conflict
const local = { draft: { odometer: 88100 } } as LocalCheckInDraft
const dialog = () => screen.queryByTestId('check-in-conflict-dialog')
const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

/** The page with its dialog; `answer` and `fail` settle the reload, `newConflict` raises the next conflict. */
function show() {
  let answer = () => {}
  let fail = () => {}
  let newConflict = () => {}
  load.mockImplementation(() => new Promise((resolve, reject) => {
    answer = () => resolve(record)
    fail = () => reject(new Error('502'))
  }))
  const page = {
    replaceDraft: vi.fn(),
    reapplyLocalDraft: vi.fn(),
    settleWithoutServer: vi.fn(() => 7),
    discardLocalDraft: vi.fn(async () => undefined),
  }
  function Host() {
    const { conflict, openConflict, closeConflict } = useCheckInConflict()
    useEffect(() => {
      newConflict = () => openConflict(false)
      openConflict(false)
    }, [openConflict])
    return (
      <CheckInConflictDialogHost
        conflict={conflict}
        orderId="order-1"
        localDraftRef={{ current: local }}
        replaceDraft={page.replaceDraft}
        reapplyLocalDraft={page.reapplyLocalDraft}
        settleWithoutServer={page.settleWithoutServer}
        offline={{ discardLocalDraft: page.discardLocalDraft }}
        onClose={closeConflict}
      />
    )
  }
  render(<QueryClientProvider client={new QueryClient()}><Host /></QueryClientProvider>)
  return {
    ...page,
    answer: () => act(async () => answer()),
    fail: () => act(async () => fail()),
    newConflict: () => act(async () => newConflict()),
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('holds the page until the server version is in the draft', async () => {
  const page = show()
  choose(text.keepServer)

  expect(dialog()).toBeInTheDocument()
  expect(screen.getByRole('button', { name: text.keepServer })).toBeDisabled()
  expect(screen.getByRole('button', { name: text.keepServer })).toHaveAttribute('aria-busy', 'true')
  expect(page.replaceDraft).not.toHaveBeenCalled()

  await page.answer()
  expect(dialog()).not.toBeInTheDocument()
  expect(page.replaceDraft).toHaveBeenCalledWith(expect.objectContaining({ odometer: 89000 }), 99)
  expect(page.discardLocalDraft).toHaveBeenCalledTimes(1)
})

it.each([
  ['the connection drops', () => window.dispatchEvent(new Event('offline'))],
  ['the time limit is over', () => vi.advanceTimersByTime(CONFLICT_LOAD_LIMIT_MS)],
])('lets the page go when %s, and a late answer replaces nothing', async (_, stop) => {
  const page = show()
  choose(text.keepServer)
  await act(async () => void stop())

  expect(dialog()).not.toBeInTheDocument()
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(page.settleWithoutServer).toHaveBeenCalledTimes(1)

  await page.answer()
  expect(page.replaceDraft).not.toHaveBeenCalled()
  expect(page.discardLocalDraft).not.toHaveBeenCalled()
})

it('asks for nothing while offline, so no reload resumes later over newer input', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const page = show()
  choose(text.keepServer)
  await act(async () => {})

  expect(dialog()).not.toBeInTheDocument()
  expect(load).not.toHaveBeenCalled()
  expect(page.discardLocalDraft).not.toHaveBeenCalled()
})

it('keeps the local draft and its photos when the reload fails, and says so', async () => {
  const page = show()
  choose(text.keepServer)
  await page.fail()

  expect(dialog()).not.toBeInTheDocument()
  expect(page.replaceDraft).not.toHaveBeenCalled()
  expect(page.discardLocalDraft).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledTimes(1)
})

it('hands the local draft to the autosave on top of the loaded revision and does not wait for the save', async () => {
  const page = show()
  choose(text.reapplyLocal)
  await page.answer()

  expect(page.reapplyLocalDraft).toHaveBeenCalledWith(local, 99)
  expect(dialog()).not.toBeInTheDocument()
})

it('puts the local draft back on the revision the page has when the server does not answer', async () => {
  const page = show()
  choose(text.reapplyLocal)
  await act(async () => void window.dispatchEvent(new Event('offline')))

  expect(page.reapplyLocalDraft).toHaveBeenCalledWith(local, 7)
  expect(dialog()).not.toBeInTheDocument()
})

it('leaves a conflict open that came up while the first one was being answered', async () => {
  const page = show()
  choose(text.keepServer)
  await page.newConflict()
  await page.answer()

  expect(dialog()).toBeInTheDocument()
  expect(screen.getByRole('button', { name: text.keepServer })).toBeEnabled()
  expect(page.replaceDraft).not.toHaveBeenCalled()
  expect(page.discardLocalDraft).not.toHaveBeenCalled()
})
