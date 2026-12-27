import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReceiveDocumentFields } from './ReceiveDocumentFields'

registerGermanUiForTests()

const fields = (receivedOn: string) => (
  <ReceiveDocumentFields
    values={{ deliveryNoteNumber: '', receivedOn, note: '' }}
    orderedAt="2026-03-10T09:00:00.000Z"
    onChange={vi.fn()}
  />
)

describe('ReceiveDocumentFields delivery date hint (AUT-3305)', () => {
  afterEach(cleanup)

  it('WHEN the delivery date is before the order date THEN a hint names the order date', () => {
    render(fields('1999-01-01'))
    expect(screen.getByRole('status').textContent).toBe('Vor dem Bestelldatum (10.03.2026)')
  })

  it.each(['2026-03-10', '2026-03-11', ''])('WHEN the delivery date is "%s" THEN there is no hint', (receivedOn) => {
    render(fields(receivedOn))
    expect(screen.queryByRole('status')).toBeNull()
  })
})
