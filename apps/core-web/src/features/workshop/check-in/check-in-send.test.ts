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

function input(send: ReturnType<typeof vi.fn<Send>>, unanswered: typeof snapshot | null = null) {
  return {
    orderId: 'order-1',
    snapshot,
    signal: new AbortController().signal,
    turn: createCheckInSendTurn(),
    knownRevision: () => 1,
    baseline: (): typeof snapshot | null => null,
    unansweredRef: { current: unanswered ? [{ snapshot: unanswered, revision: 1 }] : [] },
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
    expect(request.unansweredRef.current).toEqual([{ snapshot, revision: 1 }])
  })

  it('takes over the revision of its own unanswered save', async () => {
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValue({ ...record, revision: 2 })
    const send = vi.fn<Send>().mockRejectedValueOnce(conflict).mockResolvedValue({ ...record, revision: 3 })

    const request = input(send, snapshot)
    await expect(sendCheckInDraft(request)).resolves.toMatchObject({ revision: 3 })
    expect(send.mock.calls[1][0].body.expected_revision).toBe(2)
    // A photo queued on revision 1 follows both own saves.
    expect(request.turn.revision(1)).toBe(3)
  })

  it('leaves out links to queued photos and waits when nothing else changed', async () => {
    const linked = { ...snapshot, damage_markers: [{ ...marker, media_ids: ['photo-a'] }] }
    const send = vi.fn<Send>().mockResolvedValue({ ...record, revision: 2 })
    const onOutgoing = vi.fn()
    const pendingMediaIds = async () => ['photo-a']

    await sendCheckInDraft({ ...input(send), snapshot: linked, pendingMediaIds, onOutgoing })
    expect(send.mock.calls[0][0].body.damage_markers?.[0].media_ids).toEqual([])

    const sent = onOutgoing.mock.calls[0][0]
    await expect(
      sendCheckInDraft({ ...input(send), snapshot: linked, pendingMediaIds, baseline: () => sent }),
    ).resolves.toBe('unsent')
    expect(send).toHaveBeenCalledTimes(1)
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
      turn.noteRevision(1)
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

  const marker = { id: 'm1', zone_id: 'FRONT_BUMPER' as const, type: 'SCRATCH' as const, note: '', media_ids: [] as string[] }
  // JSONB hands the keys back in another order than the client wrote them.
  const stored = { id: 'm1', note: '', type: 'SCRATCH', zone_id: 'FRONT_BUMPER', media_ids: [] as string[] }
  const edited = { ...snapshot, key_count: 9 }

  it.each([
    ['a damage marker whose keys come back reordered', [{ ...snapshot, damage_markers: [marker] }], [stored]],
    ['an earlier unanswered save after a second failed one', [snapshot, edited], []],
  ])('recognises its own save: %s', async (_name, sent, markers) => {
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValue({ ...record, revision: 2, damage_markers_json: markers as never })
    const send = vi.fn<Send>().mockRejectedValueOnce(conflict).mockResolvedValue({ ...record, revision: 3 })
    const request = input(send)
    request.unansweredRef.current = sent.map((draft) => ({ snapshot: draft, revision: 1 }))

    await expect(sendCheckInDraft(request)).resolves.toMatchObject({ revision: 3 })
    expect(request.unansweredRef.current).toEqual([])
  })

  it('sends again when only the revision moved, as after a photo whose answer was lost', async () => {
    vi.mocked(fetchWorkshopCheckInRecord).mockResolvedValue({ ...record, revision: 2 })
    const send = vi.fn<Send>().mockRejectedValueOnce(conflict).mockResolvedValue({ ...record, revision: 3 })
    const request = { ...input(send), snapshot: edited, baseline: () => snapshot }

    await expect(sendCheckInDraft(request)).resolves.toMatchObject({ revision: 3 })
    expect(send.mock.calls[1][0].body).toMatchObject({ expected_revision: 2, key_count: 9 })
  })

  it('still knows the first unanswered save when the read after the conflict fails', async () => {
    vi.mocked(fetchWorkshopCheckInRecord).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const request = input(vi.fn<Send>().mockRejectedValue(conflict), snapshot)

    await expect(sendCheckInDraft(request)).resolves.toBe('unsent')
    expect(request.unansweredRef.current).toHaveLength(1)
  })
})

describe('createCheckInSendTurn', () => {
  it.each([
    ['its own upload from exactly the base', 1, 2],
    ['an upload sent from a foreign revision', 2, 1],
  ])('moves a pinned base only across its own sends: %s', (_name, sentFrom, expected) => {
    const turn = createCheckInSendTurn()
    turn.noteRevision(sentFrom)

    expect(turn.revision(1)).toBe(expected)
  })
})
