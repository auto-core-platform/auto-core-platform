import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { workshopCheckInKeys, type WorkshopCheckIn } from '@/api/workshop-check-in'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { draftFromCheckIn } from './check-in-draft'
import type { useCheckInOffline } from './useCheckInOffline'
import { WorkshopCheckInFlow } from './WorkshopCheckInFlow'

type OfflineOptions = Parameters<typeof useCheckInOffline>[0]

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  offline: { options: null as unknown },
  persist: vi.fn(),
  discard: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: 'ADMIN' } }) }))
vi.mock('@/api/workshop', () => ({
  workshopKeys: { all: ['workshop'] },
  useWorkshopOrder: () => ({ data: { id: 'order-1', status: 'INTAKE', order_number: 'WO-SYNTH-1' } }),
  useGenerateWorkshopPdf: () => vi.fn(),
}))
// The device store; everything else on the page is real.
vi.mock('./useCheckInOffline', () => ({
  useCheckInOffline: (options: unknown) => {
    mocks.offline.options = options
    return {
      queuedPhotos: [],
      localSaveStatus: 'idle',
      persistDraftLocally: mocks.persist,
      markDraftSynced: async () => undefined,
      discardLocalDraft: mocks.discard,
      pendingPhotoIds: async () => [],
    }
  },
}))
vi.mock('./CheckInOdometerField', () => ({ CheckInOdometerField: () => null }))
vi.mock('./CheckInConditionStep', () => ({ CheckInConditionStep: () => null }))
vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({ TyreMeasurementSection: () => null }))

const text = deWorkshop.checkIn.offline.conflict
const condition = { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

/** Like the API: a save needs the current revision, moves it by one and drops double warning lights. */
function createServer() {
  const server = {
    record: {
      id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 1, odometer: 88000, fuel_level: 60,
      condition_json: condition, damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [] as string[],
    } as Record<string, unknown> & { revision: number },
    readsFail: false,
    /** A colleague's save, or an own photo when nothing changes. */
    change: (fields: Record<string, unknown> = {}) => {
      server.record = { ...server.record, ...fields, revision: server.record.revision + 1 }
    },
  }
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/orders/order-1/check-in')) return json(200, { data: [] })
    if (init?.method !== 'PATCH') return server.readsFail ? json(502, {}) : json(200, server.record)
    const { expected_revision, condition: sentCondition, damage_markers, warning_lights, ...fields } = JSON.parse(String(init.body))
    if (server.record.status === 'COMPLETED') return json(409, { code: 'CHECK_IN_COMPLETED' })
    if (expected_revision !== server.record.revision) return json(409, { code: 'CHECK_IN_CONFLICT' })
    server.change({
      ...fields,
      condition_json: { schema_version: 1, ...sentCondition },
      damage_markers_json: damage_markers,
      warning_lights: [...new Set(warning_lights as string[])],
    })
    return json(200, server.record)
  })
  return server
}

let server: ReturnType<typeof createServer>
let client: QueryClient

const field = (id: string) => document.getElementById(id) as HTMLInputElement
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } })
/** Warning lights are taken over when the field is left. */
const enterLights = (value: string) => {
  type('check-in-warning-lights', value)
  fireEvent.blur(field('check-in-warning-lights'))
}
const refetch = () => act(async () => {
  await client.invalidateQueries({ queryKey: workshopCheckInKeys.record('order-1') })
  // The query hands its result to the page in the next task.
  await new Promise((resolve) => setTimeout(resolve, 20))
})
const choose = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const dialog = () => screen.queryByTestId('check-in-conflict-dialog')
const dialogClosed = () => waitFor(() => expect(dialog()).not.toBeInTheDocument())
/** Longer than the autosave waits. */
const afterAutosave = () => act(() => new Promise((resolve) => setTimeout(resolve, 900)))

beforeEach(async () => {
  server = createServer()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><WorkshopCheckInFlow orderId="order-1" /></MemoryRouter></QueryClientProvider>)
  await waitFor(() => expect(field('check-in-fuel')).toHaveValue(60))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const colleagueChanges: Array<[string, Record<string, unknown>]> = [
  ['items left', { items_left: 'Kindersitz' }],
  ['exterior notes', { condition_json: { ...condition, exterior_notes: 'Kratzer links' } }],
  ['warning lights', { warning_lights: ['ABS'] }],
]

describe('a colleague edits the same check-in', () => {
  it.each(colleagueChanges)('keeps their %s when this page saves after a refetch', async (_name, theirs) => {
    server.change(theirs)
    await refetch()
    type('check-in-fuel', '40')
    await afterAutosave()

    expect(server.record).toMatchObject({ ...theirs, fuel_level: 40 })
    expect(dialog()).not.toBeInTheDocument()
  })

  it.each(colleagueChanges)('keeps their %s when "keep server" cannot load and the user types on', async (_name, theirs) => {
    type('check-in-fuel', '40')
    server.change({ ...theirs, fuel_level: 50 })
    await refetch()
    await screen.findByTestId('check-in-conflict-dialog')
    // An own photo moves the revision once more.
    server.change()
    await refetch()
    server.readsFail = true
    choose(text.keepServer)
    await dialogClosed()

    type('check-in-key-count', '2')
    await afterAutosave()
    expect(server.record).toMatchObject({ ...theirs, fuel_level: 50 })
    expect(mocks.discard).not.toHaveBeenCalled()
  })

  it('drops a save that still waits when "keep server" puts the server version in the form', async () => {
    type('check-in-fuel', '40')
    server.change({ items_left: 'Kindersitz', fuel_level: 50 })
    await refetch()
    await screen.findByTestId('check-in-conflict-dialog')
    // The refetch reports the conflict before the autosave has sent anything; this save waits behind the dialog.
    type('check-in-key-count', '2')
    choose(text.keepServer)
    await dialogClosed()
    await afterAutosave()

    expect(field('check-in-fuel')).toHaveValue(50)
    expect(server.record).toMatchObject({ items_left: 'Kindersitz', fuel_level: 50, key_count: 0 })
    // The queued photos stay.
    expect(mocks.discard).toHaveBeenCalledWith(undefined)
  })

  it('stores the draft on the device with the revision it is based on, not the newest one seen', async () => {
    type('check-in-fuel', '40')
    server.change({ fuel_level: 50 })
    await refetch()
    await screen.findByTestId('check-in-conflict-dialog')
    server.readsFail = true
    mocks.persist.mockClear()
    type('check-in-key-count', '2')

    expect(mocks.persist).toHaveBeenCalledWith(
      expect.objectContaining({ fuel_level: 40, key_count: 2 }), true, expect.objectContaining({ baseRevision: 1 }),
    )
  })

  it('shows the completed protocol when "discard local" cannot load, and discards nothing', async () => {
    type('check-in-fuel', '40')
    type('check-in-items-left', 'Koffer')
    server.change({ status: 'COMPLETED', fuel_level: 50, items_left: 'Kindersitz' })
    await refetch()
    await screen.findByTestId('check-in-conflict-dialog')
    server.readsFail = true
    choose(text.discardLocal)
    await dialogClosed()

    expect(field('check-in-fuel')).toHaveValue(50)
    expect(field('check-in-items-left')).toHaveValue('Kindersitz')
    expect(mocks.discard).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalled()
  })

  it.each(colleagueChanges)('keeps their %s without a question when the save is the first to hear of it', async (_name, theirs) => {
    server.change(theirs)
    type('check-in-fuel', '40')
    await afterAutosave()

    await waitFor(() => expect(server.record).toMatchObject({ ...theirs, fuel_level: 40 }))
    expect(field('check-in-fuel')).toHaveValue(40)
    expect(dialog()).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each(colleagueChanges)('keeps their %s when the user reapplies the own draft for another field', async (_name, theirs) => {
    server.change({ ...theirs, fuel_level: 50 })
    type('check-in-fuel', '40')
    await screen.findByTestId('check-in-conflict-dialog')
    choose(text.reapplyLocal)
    await dialogClosed()

    await waitFor(() => expect(server.record).toMatchObject({ ...theirs, fuel_level: 40 }))
  })

  it('offers to discard draft and photos when a photo is refused because the check-in was completed', async () => {
    server.change({ status: 'COMPLETED' })
    act(() => (mocks.offline.options as OfflineOptions).onCompletedRemotely?.())
    await screen.findByText(text.completedTitle)
    await waitFor(() => expect((mocks.offline.options as OfflineOptions).readOnly).toBe(true))
    choose(text.discardLocal)

    await waitFor(() => expect(mocks.discard).toHaveBeenCalledWith({ withPhotos: true }))
    await dialogClosed()
  })

  it('reapplies the typed values, also when a photo moves the revision while the dialog is open', async () => {
    server.change({ fuel_level: 50 })
    type('check-in-fuel', '40')
    await screen.findByTestId('check-in-conflict-dialog')
    await waitFor(() => expect(field('check-in-fuel')).toHaveValue(50))
    server.change()
    await refetch()
    choose(text.reapplyLocal)

    await waitFor(() => expect(server.record.fuel_level).toBe(40))
  })
})

describe('own changes that move the revision', () => {
  it('raises no conflict when a photo or checklist answer moved it while the user types', async () => {
    type('check-in-fuel', '40')
    server.change()
    await refetch()

    await afterAutosave()
    expect(server.record.fuel_level).toBe(40)
    expect(dialog()).not.toBeInTheDocument()
  })

  it('raises no conflict when the server stored the own save in another form', async () => {
    enterLights('ABS, ABS')
    await afterAutosave()
    expect(server.record.warning_lights).toEqual(['ABS'])
    enterLights('ABS, ABS, ESP')
    server.change()
    await refetch()

    await afterAutosave()
    expect(server.record.warning_lights).toEqual(['ABS', 'ESP'])
    expect(dialog()).not.toBeInTheDocument()
  })
})

describe('a draft stored on the device before a reload', () => {
  const onServer = draftFromCheckIn(createServer().record as unknown as WorkshopCheckIn)
  const basis = { base: [onServer], own: [] }
  /** Typed on revision 1; the page shows the newer record of a colleague. */
  const reopen = async (draft: typeof onServer, theirs: Record<string, unknown>, known: { basis?: typeof basis } = { basis }) => {
    server.change(theirs)
    await refetch()
    act(() => (mocks.offline.options as OfflineOptions).onHydrateConflict?.({ draft, serverBaseRevision: 1, serverRevision: 2, ...known }))
  }

  it('goes on top of the changes of a colleague without a question', async () => {
    await reopen({ ...onServer, fuel_level: 40 }, { items_left: 'Kindersitz' })

    await waitFor(() => expect(server.record).toMatchObject({ items_left: 'Kindersitz', fuel_level: 40 }))
    expect(dialog()).not.toBeInTheDocument()
  })

  it('sends nothing when the draft has no own change', async () => {
    await reopen(onServer, { items_left: 'Kindersitz' })
    await afterAutosave()

    expect(dialog()).not.toBeInTheDocument()
    expect(server.record.revision).toBe(2)
  })

  it.each([
    ['both sides changed a field', { basis }],
    ['the device copy does not say what it was typed on', {}],
  ])('asks when %s', async (_name, known) => {
    await reopen({ ...onServer, fuel_level: 40 }, { fuel_level: 50 }, known)

    expect(await screen.findByTestId('check-in-conflict-dialog')).toBeInTheDocument()
    expect(server.record.fuel_level).toBe(50)
  })
})
