import { describe, expect, it, vi } from 'vitest'
import { saveSellerSnapshot, withoutInvalidFields } from './legal-entity-seller-save'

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

  it('keeps the saved value for invalid required fields and sends the rest', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    await saveSellerSnapshot({
      snapshot: { ...saved, street: '', vatId: 'ATU12345678' },
      saved: { ...saved, street: 'Annenstraße 12' },
      country: 'AT',
      keepSaved: ['street'],
      send,
      onServerIssues: vi.fn(),
    })
    expect(send).toHaveBeenCalledWith({ ...saved, street: 'Annenstraße 12', vatId: 'ATU12345678' })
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
