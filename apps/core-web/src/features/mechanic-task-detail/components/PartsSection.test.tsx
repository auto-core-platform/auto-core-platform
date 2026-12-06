import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { PartsSection } from './PartsSection'

const lines = [
  { id: 'l1', type: 'PART', description: 'Oil filter', qty: 1, partExecutionStatus: 'PENDING_PICK' },
  { id: 'l2', type: 'PART', description: 'Seal', qty: 2, partExecutionStatus: 'REQUESTED' },
  { id: 'l3', type: 'PART', description: 'Air filter', qty: 1, partExecutionStatus: 'STAGED' },
] as React.ComponentProps<typeof PartsSection>['partItems']

afterEach(cleanup)

describe('PartsSection status', () => {
  beforeEach(async () => {
    await changeUiLanguage('en')
  })

  it('shows Requested for open requests and Staged once the part is ready', () => {
    render(<PartsSection partItems={lines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} />)

    expect(screen.getAllByText('Requested')).toHaveLength(2)
    expect(screen.getByText('Staged')).toBeInTheDocument()
    expect(screen.queryByText(/€/)).not.toBeInTheDocument()
  })

  it('shows the German labels', async () => {
    await changeUiLanguage('de')
    render(<PartsSection partItems={lines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} />)

    expect(screen.getAllByText('Angefordert')).toHaveLength(2)
    expect(screen.getByText('Bereitgelegt')).toBeInTheDocument()
  })
})
