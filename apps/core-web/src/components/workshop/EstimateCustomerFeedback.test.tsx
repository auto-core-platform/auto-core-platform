import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { EstimateCustomerFeedback } from './EstimateCustomerFeedback'

const version = (patch: Record<string, unknown>) =>
  ({ version: 1, approval: null, customer_questions: [], ...patch }) as unknown as WorkshopEstimateVersionSummary

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

afterEach(() => {
  cleanup()
})

describe('EstimateCustomerFeedback (AUT-3887)', () => {
  it('shows the decline reason with the comment as plain text', () => {
    render(<EstimateCustomerFeedback version={version({ approval: { decline_reason: 'ELSEWHERE', decline_comment: '<b>Freund</b>' } })} />)
    const line = screen.getByTestId('estimate-decline-reason-1')
    expect(line.textContent).toBe('Ablehnungsgrund: Anderswo · <b>Freund</b>')
    expect(line.querySelector('b')).toBeNull()
  })

  it('lists the questions of the customer', () => {
    render(
      <EstimateCustomerFeedback
        version={version({ customer_questions: [{ id: 'q1', text: 'Kundenfrage zu KV-1: <i>warum?</i>', asked_at: '2026-01-01T00:00:00Z' }] })}
      />,
    )
    const list = screen.getByTestId('estimate-questions-1')
    expect(list.textContent).toBe('Kundenfrage zu KV-1: <i>warum?</i>')
    expect(list.querySelector('i')).toBeNull()
  })

  it('renders nothing without a reason or question', () => {
    const { container } = render(<EstimateCustomerFeedback version={version({ approval: { decline_reason: null, decline_comment: null } })} />)
    expect(container.textContent).toBe('')
  })
})
