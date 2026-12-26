import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import { RECALL_BILLING_CODE, RecallBillingCancelled, withRecallBillingConfirmation } from './recall-billing'

registerGermanUiForTests()

const refusal = () => Object.assign(new Error('confirm'), { status: 409, data: { code: RECALL_BILLING_CODE } })

function start(send: (confirmed: boolean) => Promise<string>) {
  render(<EntityActionConfirmHost />)
  let result!: Promise<string>
  act(() => {
    result = withRecallBillingConfirmation(send)
    result.catch(() => undefined)
  })
  return result
}

describe('withRecallBillingConfirmation (AUT-4590)', () => {
  afterEach(cleanup)

  it('asks and sends again as confirmed', async () => {
    const send = vi.fn().mockRejectedValueOnce(refusal()).mockResolvedValue('draft')
    const result = start(send)

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Rückruf dem Kunden verrechnen?')
    fireEvent.click(screen.getByRole('button', { name: 'Kunde zahlt' }))

    await expect(result).resolves.toBe('draft')
    expect(send.mock.calls).toEqual([[false], [true]])
  })

  it('creates nothing when the question is cancelled', async () => {
    const send = vi.fn().mockRejectedValue(refusal())
    const result = start(send)

    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }))

    await expect(result).rejects.toBeInstanceOf(RecallBillingCancelled)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('passes other errors through without asking', async () => {
    const result = start(vi.fn().mockRejectedValue(new Error('boom')))

    await expect(result).rejects.toThrow('boom')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
