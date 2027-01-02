import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EstimateWithdrawalNotice } from './EstimateWithdrawalNotice'

registerGermanUiForTests()

type Contract = NonNullable<WorkshopEstimateVersionSummary['distance_contract']>

const running: Contract = { early_start_requested: false, withdrawal_ends_at: '2027-01-16T23:00:00Z', withdrawn_at: null }

function renderNotice(contract: Contract | null, status = 'APPROVED') {
  const version = { version: 1, status, distance_contract: contract } as unknown as WorkshopEstimateVersionSummary
  return render(<EstimateWithdrawalNotice version={version} />)
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-05T10:00:00Z'))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('EstimateWithdrawalNotice (AUT-4239)', () => {
  it('shows date and time of the withdrawal', () => {
    renderNotice({ ...running, withdrawn_at: '2027-01-04T13:30:00Z' })

    expect(screen.getByText(/Widerrufen am 04\.01\.2027.*14:30/)).toBeInTheDocument()
    expect(screen.queryByText(/Beginn erst ab/)).not.toBeInTheDocument()
  })

  it('shows the first day work may start while the period runs', () => {
    renderNotice(running)

    expect(screen.getByText('Beginn erst ab 17.01.2027 (Widerrufsfrist)')).toBeInTheDocument()
  })

  it('says that an early start was requested', () => {
    renderNotice({ ...running, early_start_requested: true })

    expect(screen.getByText('Vorzeitiger Beginn innerhalb der Widerrufsfrist verlangt')).toBeInTheDocument()
    expect(screen.queryByText(/Beginn erst ab/)).not.toBeInTheDocument()
  })

  it.each([
    ['no distance contract', null, 'APPROVED'],
    ['a period that is over', { ...running, withdrawal_ends_at: '2027-01-04T23:00:00Z' }, 'APPROVED'],
    ['a version that is not approved', running, 'SENT'],
  ])('shows nothing for %s', (_name, contract, status) => {
    const { container } = renderNotice(contract, status)

    expect(container).toBeEmptyDOMElement()
  })
})
