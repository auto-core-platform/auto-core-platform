// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'
import { fetchWorkshopCheckInRecord } from '@/api/workshop-check-in'
import { draftFromCheckIn } from './check-in-draft'
import { createCheckInSendTurn, sendCheckInDraft } from './check-in-send'

vi.mock('@/api/workshop-check-in', () => ({ fetchWorkshopCheckInRecord: vi.fn() }))

const record = {
  id: 'check-in-1',
  revision: 1,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [],
  items_left: '',
  key_count: 1,
  warning_lights: [],
  odometer: 100,
  fuel_level: 50,
} as unknown as WorkshopCheckIn
const snapshot = draftFromCheckIn(record)
const conflict = { code: 'CHECK_IN_CONFLICT' }

type Send = Parameters<typeof sendCheckInDraft>[0]['send']

function input(send: ReturnType<typeof vi.fn<Send>>, unconfirmed: typeof snapshot | null = null) {
  return {
    orderId: 'order-1',
    snapshot,
    signal: new AbortController().signal,
    turn: createCheckInSendTurn(),
    knownRevision: () => 1,
    unconfirmedRef: { current: unconfirmed },
    send,
  }
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('sendCheckInDraft', () => {
  it('sends nothing offline, even while another request is still running', async () => {
    setOnline(false)
    const send = vi.fn<Send>()
    const request = input(send)
    void request.turn.run(() => new Promise(() => {}))

    await expect(sendCheckInDraft(request)).resolves.toBe('unsent')
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps the draft as unconfirmed when the connection drops', async () => {
    const request = input(vi.fn<Send>().mockRejectedValue(new TypeError('Failed to fetch')))

    await expect(sendCheckInDraft(request)).resolves.toBe('unsent')
    expect(request.unconfirmedRef.current).toBe(snapshot)
  })

  it('takes over the revision of its own unanswered save', async () => {
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValue({ ...record, revision: 2 })
    const send = vi.fn<Send>().mockRejectedValueOnce(conflict).mockResolvedValue({ ...record, revision: 3 })

    await expect(sendCheckInDraft(input(send, snapshot))).resolves.toMatchObject({ revision: 3 })
    expect(send.mock.calls[1][0].body.expected_revision).toBe(2)
  })

  it('keeps the conflict when the server holds someone else’s change', async () => {
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValue({ ...record, revision: 2, odometer: 999 })
    const send = vi.fn<Send>().mockRejectedValue(conflict)

    await expect(sendCheckInDraft(input(send, snapshot))).rejects.toBe(conflict)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends one request at a time, each with the newest revision', async () => {
    const turn = createCheckInSendTurn()
    let release = () => {}
    const first = turn.run(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      turn.noteRevision(2)
    })
    const send = vi.fn<Send>().mockResolvedValue({ ...record, revision: 3 })
    const second = sendCheckInDraft({ ...input(send), turn })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()

    release()
    await Promise.all([first, second])
    expect(send.mock.calls[0][0].body.expected_revision).toBe(2)
  })

  it('drops a waiting draft that a newer one replaced', async () => {
    const controller = new AbortController()
    const send = vi.fn<Send>()
    controller.abort()

    await expect(sendCheckInDraft({ ...input(send), signal: controller.signal })).resolves.toBe('superseded')
    expect(send).not.toHaveBeenCalled()
  })
})
