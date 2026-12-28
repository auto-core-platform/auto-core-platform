import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { ensureNamespaceLoaded } from '@/lib/i18n'
import { EstimateDeviationCell } from './EstimateDeviationCell'

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

afterEach(cleanup)

const row = { current_total_gross: null, deviation_pct: null, deviates: false, changed_since_send: false }

describe('EstimateDeviationCell (AUT-3878)', () => {
  it('marks a sent estimate whose order changed', () => {
    const { container } = render(<EstimateDeviationCell row={{ ...row, changed_since_send: true }} />)
    expect(container.textContent).toBe('Auftrag geändert')
  })

  it('shows a dash for a sent estimate that still matches its order', () => {
    render(<EstimateDeviationCell row={row} />)
    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.queryByText('Auftrag geändert')).toBeNull()
  })
})
