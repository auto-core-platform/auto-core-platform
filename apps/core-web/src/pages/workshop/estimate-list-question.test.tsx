import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { EstimateListRow } from '@/features/actions/estimate-row-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { EstimateFollowUpCell } from './estimate-list-cells'

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
  await ensureNamespaceLoaded('vehicles')
})

afterEach(() => {
  cleanup()
})

describe('EstimateFollowUpCell customer questions (AUT-3887)', () => {
  const row = {
    version_id: 'v1',
    status: 'SENT',
    follow_up: null,
    follow_up_call_block_reason: null,
    customer_questions: ['Kundenfrage zu KV-1: Geht es auch günstiger?'],
  } as unknown as EstimateListRow

  it('shows the question under "Nachfassen" of a sent estimate', () => {
    render(
      <MemoryRouter>
        <EstimateFollowUpCell row={row} canFollowUp={false} onFollowUp={() => undefined} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('estimate-list-question').textContent).toBe('Kundenfrage zu KV-1: Geht es auch günstiger?')
  })
})
