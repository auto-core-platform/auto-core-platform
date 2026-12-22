import { describe, expect, it, vi } from 'vitest'
import {
  adoptServerState,
  changedFields,
  createSaveQueue,
  saveSellerSnapshot,
  withoutInvalidFields,
} from './legal-entity-seller-save'

const saved = { iban: '', bic: '', email: '', vatId: '', taxNumber: '', street: '' }

describe('saveSellerSnapshot', () => {
  it('sends valid fields and keeps the saved value for the invalid IBAN', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    const result = await saveSellerSnapshot({
      snapshot: { ...saved, street: 'Annenstraße 12', iban: 'AT61 1904 3002 3457 3200' },
      saved,
      country: 'AT',
      send,
      onServerIssues: vi.fn(),
    })
    expect(send).toHaveBeenCalledWith({ ...saved, street: 'Annenstraße 12' })
    expect(result?.result).toBe('ok')
  })

  it('does not send fields the server already rejected', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    await saveSellerSnapshot({
      snapshot: { ...saved, street: 'x', bic: 'BKAUATWW' },
      saved,
      country: 'AT',
      serverErrors: { bic: 'LEGAL_ENTITY_BIC_INVALID' },
      send,
      onServerIssues: vi.fn(),
    })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({ ...saved, street: 'x' })
  })

  it('sends nothing when only invalid fields changed', async () => {
    const send = vi.fn()
    const result = await saveSellerSnapshot({
      snapshot: { ...saved, vatId: 'ATU1234' },
      saved,
      country: 'AT',
      send,
      onServerIssues: vi.fn(),
    })
    expect(result).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('reports server field issues and retries once without those fields', async () => {
    const issueError = Object.assign(new Error('bad'), {
      status: 400,
      data: {
        code: 'LEGAL_ENTITY_VALIDATION_FAILED',
        field_issues: [{ field: 'bic', code: 'LEGAL_ENTITY_BIC_INVALID' }],
      },
    })
    const send = vi.fn().mockRejectedValueOnce(issueError).mockResolvedValueOnce('ok')
    const onServerIssues = vi.fn()
    const result = await saveSellerSnapshot({
      snapshot: { ...saved, street: 'x', bic: 'BKAUATWW' },
      saved,
      country: 'AT',
      send,
      onServerIssues,
    })
    expect(onServerIssues).toHaveBeenCalledWith({ bic: 'LEGAL_ENTITY_BIC_INVALID' })
    expect(send).toHaveBeenLastCalledWith({ ...saved, street: 'x' })
    expect(result?.result).toBe('ok')
  })

  it('rethrows errors without field issues', async () => {
    const send = vi.fn().mockRejectedValue(new Error('network'))
    await expect(
      saveSellerSnapshot({ snapshot: { ...saved, street: 'x' }, saved, country: 'AT', send, onServerIssues: vi.fn() }),
    ).rejects.toThrow('network')
  })
})

describe('withoutInvalidFields', () => {
  it('restores only fields with errors', () => {
    expect(
      withoutInvalidFields({ ...saved, iban: 'bad', street: 'new' }, saved, { iban: 'LEGAL_ENTITY_IBAN_INVALID' }),
    ).toEqual({ ...saved, street: 'new' })
  })
})

describe('changedFields (AUT-3391)', () => {
  const before = { id: 'le-1', iban: 'AT48', phone: null as string | null, paymentTermsDays: 14 }

  it('keeps only the id and the edited fields', () => {
    expect(changedFields({ ...before, phone: '1' }, before)).toEqual({ id: 'le-1', phone: '1' })
  })

  it('keeps a cleared field as null', () => {
    expect(changedFields(before, { ...before, phone: '1' })).toEqual({ id: 'le-1', phone: null })
  })

  it('returns only the id when nothing changed', () => {
    expect(changedFields({ ...before }, before)).toEqual({ id: 'le-1' })
  })
})

describe('adoptServerState (AUT-3391)', () => {
  const before = { iban: 'AT48', phone: '', street: 'Alt', bic: '' }
  const sent = { ...before, phone: '123 ', bic: 'bkau atww' }
  const server = { iban: 'DE89', phone: '123', street: 'Neu', bic: 'BKAUATWW' }
  const adopt = (current: typeof before) =>
    adoptServerState({ current, sent, saved: before, server, normalized: ['bic'] })

  it('takes unchanged and normalized fields from the server and keeps the typed text of changed ones', () => {
    expect(adopt(sent)).toEqual({ iban: 'DE89', phone: '123 ', street: 'Neu', bic: 'BKAUATWW' })
  })

  it('keeps fields the user typed in after sending', () => {
    expect(adopt({ ...sent, street: 'Tippe', bic: 'X' })).toEqual({
      iban: 'DE89',
      phone: '123 ',
      street: 'Tippe',
      bic: 'X',
    })
  })
})

describe('createSaveQueue (AUT-3391)', () => {
  it('starts a task only after the one before has settled, also after a failure', async () => {
    const enqueue = createSaveQueue()
    const order: string[] = []
    let fail: (error: Error) => void = () => undefined
    const first = enqueue(
      () =>
        new Promise<void>((_, reject) => {
          order.push('first')
          fail = reject
        }),
    )
    const second = enqueue(async () => {
      order.push('second')
    })
    await Promise.resolve()
    expect(order).toEqual(['first'])
    fail(new Error('network'))
    await expect(first).rejects.toThrow('network')
    await second
    expect(order).toEqual(['first', 'second'])
  })
})
