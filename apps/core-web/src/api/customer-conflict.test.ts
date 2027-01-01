import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { customerConflictStore, isDiscardedUpdate, saveWithConflictChoice } from './customer-conflict'

const refusal = () => Object.assign(new Error('refused'), { status: 409, data: { code: 'CUSTOMER_FIELD_CONFLICT' } })
/** Answers the question as soon as it is asked. */
const answerWith = (choice: 'mine' | 'theirs' | null) =>
  customerConflictStore.subscribe(() => {
    const conflict = customerConflictStore.get()
    if (conflict) queueMicrotask(() => conflict.resolve(choice))
  })

describe('saveWithConflictChoice (AUT-4447)', () => {
  let cleanups: Array<() => void>
  beforeEach(() => {
    cleanups = [customerConflictStore.registerHost()]
  })
  afterEach(() => cleanups.forEach((done) => done()))

  const seen = { phone: '1', address_city: 'Wien', custom_fields: { color: 'red' } }

  it('names the seen value of each written field, custom fields one by one', async () => {
    const send = vi.fn().mockResolvedValue({ id: 'c' })
    await saveWithConflictChoice({ data: { phone: '2', custom_fields: { color: 'blue' } }, seen, send, readCurrent: vi.fn() })

    expect(send).toHaveBeenCalledWith({
      phone: '2',
      custom_fields: { color: 'blue' },
      expected_values: { phone: '1', custom_fields: { color: 'red' } },
    })
  })

  it('compares phone lists by their entries, whatever the key order (AUT-4905)', async () => {
    const asked = vi.fn()
    cleanups.push(customerConflictStore.subscribe(asked))
    const refused = refusal()
    const send = vi.fn().mockRejectedValue(refused)

    await expect(
      saveWithConflictChoice({
        data: { phone_numbers: [{ phone: '2', kind: null, note: null }] },
        seen: { phone_numbers: [{ phone: '1', kind: 'WORK', note: null }] },
        send,
        readCurrent: vi.fn().mockResolvedValue({ phone_numbers: [{ note: null, kind: 'WORK', phone: '1' }] }),
      }),
    ).rejects.toBe(refused)
    // Nothing differs, so there is nothing to ask and nothing is sent again.
    expect(asked).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('reads a missing and an empty phone list as the same value (AUT-4905)', async () => {
    const refused = refusal()
    const save = saveWithConflictChoice({
      data: { phone_numbers: [{ phone: '2', kind: null, note: null }] },
      seen: { phone_numbers: [] },
      send: vi.fn().mockRejectedValue(refused),
      readCurrent: vi.fn().mockResolvedValue({ phone_numbers: null }),
    })
    await expect(save).rejects.toBe(refused)
  })

  it('keeps the other entries when the user keeps the stored value of the changed one', async () => {
    cleanups.push(answerWith('theirs'))
    const send = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue({ id: 'c' })

    await saveWithConflictChoice({
      data: { phone: '2', address_city: 'Graz' },
      seen,
      send,
      readCurrent: vi.fn().mockResolvedValue({ phone: '9', address_city: 'Wien' }),
    })

    expect(send).toHaveBeenLastCalledWith({ address_city: 'Graz', expected_values: { address_city: 'Wien' } })
  })

  it('leaves a field the user did not change to the other person without asking', async () => {
    const asked = vi.fn()
    cleanups.push(customerConflictStore.subscribe(asked))
    const send = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue({ id: 'c' })

    await saveWithConflictChoice({
      data: { phone: '1', address_city: 'Graz' },
      seen,
      send,
      readCurrent: vi.fn().mockResolvedValue({ phone: '9', address_city: 'Wien' }),
    })

    expect(asked).not.toHaveBeenCalled()
    expect(send).toHaveBeenLastCalledWith({ address_city: 'Graz', expected_values: { address_city: 'Wien' } })
  })

  it('reads a stored parts discount as a number, so an untouched one is not asked about (AUT-3381)', async () => {
    const asked = vi.fn()
    cleanups.push(answerWith('mine'))
    cleanups.push(customerConflictStore.subscribe(() => customerConflictStore.get() && asked()))
    const send = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue({ id: 'c' })

    await saveWithConflictChoice({
      data: { payment_days: 30, parts_discount_percent: 15 },
      seen: { payment_days: 14, parts_discount_percent: '15' },
      send,
      readCurrent: vi.fn().mockResolvedValue({ payment_days: 14, parts_discount_percent: '20' }),
    })

    expect(asked).not.toHaveBeenCalled()
    expect(send.mock.lastCall?.[0]).not.toHaveProperty('parts_discount_percent')
    expect(send.mock.lastCall?.[0]).toMatchObject({ payment_days: 30 })
  })

  it('sends nothing more and says so when only the stored value stays', async () => {
    cleanups.push(answerWith('theirs'))
    const send = vi.fn().mockRejectedValueOnce(refusal())

    const result = await saveWithConflictChoice({ data: { phone: '2' }, seen, send, readCurrent: vi.fn().mockResolvedValue({ phone: '9' }) })

    expect(isDiscardedUpdate(result)).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the question is closed', () => answerWith(null), { phone: '9' }],
    ['the page finds nothing changed', () => answerWith('mine'), { phone: '1' }],
  ])('passes the refusal on when %s', async (_name, answer, current) => {
    cleanups.push(answer())
    const send = vi.fn().mockRejectedValue(refusal())

    await expect(
      saveWithConflictChoice({ data: { phone: '2' }, seen, send, readCurrent: vi.fn().mockResolvedValue(current) }),
    ).rejects.toMatchObject({ status: 409 })
    expect(send).toHaveBeenCalledTimes(1)
  })
})
