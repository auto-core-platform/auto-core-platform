import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { LaborPriceGroupsSection } from './LaborPriceGroupsSection'

const mocks = vi.hoisted(() => ({
  role: 'OWNER' as string,
  groups: [] as Array<Record<string, unknown>>,
  mutateAsync: vi.fn(),
  impact: undefined as { open_positions: number } | undefined,
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role as FixtureRole),
}))
vi.mock('@/api/labor', () => ({
  useLaborPriceGroups: () => ({ data: mocks.groups, isLoading: false }),
  useLaborPriceGroupRateImpact: () => ({ data: mocks.impact }),
  useSaveLaborPriceGroup: () => ({
    mutateAsync: mocks.mutateAsync,
    isPending: false,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const t = deSettings.labor.priceGroups

describe('LaborPriceGroupsSection', () => {
  beforeEach(() => {
    mocks.role = 'OWNER'
    mocks.groups = []
    mocks.mutateAsync.mockReset()
    mocks.impact = undefined
  })

  it('lists groups with code, name and rate and marks inactive ones', () => {
    mocks.groups = [
      {
        id: 'g1',
        code: 'SYN-A',
        name: 'Synthetic A',
        hourly_rate: 95.5,
        rates: [],
        is_active: true,
      },
      {
        id: 'g2',
        code: 'SYN-B',
        name: 'Synthetic B',
        hourly_rate: 80,
        rates: [],
        is_active: false,
      },
    ]
    render(<LaborPriceGroupsSection />)
    const rows = screen.getAllByTestId('price-group-row')
    expect(rows[0]).toHaveTextContent('SYN-A · Synthetic A')
    expect(rows[0]).toHaveTextContent('95,50')
    expect(rows[1]).toHaveTextContent(t.inactive)
  })

  it('shows the empty state', () => {
    render(<LaborPriceGroupsSection />)
    expect(screen.getByText(t.empty)).toBeInTheDocument()
  })

  it('renders nothing for roles that cannot manage', () => {
    mocks.role = 'SALES'
    const { container } = render(<LaborPriceGroupsSection />)
    expect(container).toBeEmptyDOMElement()
  })

  it('validates before sending', async () => {
    render(<LaborPriceGroupsSection />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t.add) }))
    fireEvent.click(await screen.findByRole('button', { name: t.save }))
    expect(await screen.findByText(t.errors.code)).toBeInTheDocument()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it('creates a group and shows a duplicate code error on 409', async () => {
    mocks.mutateAsync.mockRejectedValue({ status: 409 })
    render(<LaborPriceGroupsSection />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t.add) }))
    fireEvent.change(await screen.findByLabelText(t.code), {
      target: { value: 'SYN-A' },
    })
    fireEvent.change(screen.getByLabelText(t.name), {
      target: { value: 'Synthetic A' },
    })
    fireEvent.change(screen.getByLabelText(t.rate), {
      target: { value: '95,50' },
    })
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        id: undefined,
        data: {
          code: 'SYN-A',
          name: 'Synthetic A',
          hourly_rate: 95.5,
          is_active: true,
        },
      }),
    )
    expect(await screen.findByText(t.errors.duplicate)).toBeInTheDocument()
  })

  const flotte = {
    id: 'g1',
    code: 'FLOTTE',
    name: 'Flotte',
    hourly_rate: 112.5,
    is_active: true,
    rates: [
      { id: 'r2', hourly_rate: 130, valid_from: '2999-01-01' },
      { id: 'r1', hourly_rate: 112.5, valid_from: '2020-01-01' },
    ],
  }

  it('shows the planned rate in the row and the history in the dialog', async () => {
    mocks.groups = [flotte]
    render(<LaborPriceGroupsSection />)
    expect(screen.getByTestId('price-group-planned-rate')).toHaveTextContent('Ab 01.01.2999: € 130,00')
    fireEvent.click(screen.getByRole('button', { name: /FLOTTE/ }))
    const rows = await screen.findAllByTestId('price-group-rate-history-row')
    expect(rows[0]).toHaveTextContent(t.rateChange.planned)
    expect(rows[1]).toHaveTextContent(t.rateChange.current)
  })

  it('asks for "gültig ab" and previews affected lines when the rate changes', async () => {
    mocks.groups = [flotte]
    mocks.impact = { open_positions: 12 }
    render(<LaborPriceGroupsSection />)
    fireEvent.click(screen.getByRole('button', { name: /FLOTTE/ }))
    await screen.findByLabelText(t.rate)
    expect(screen.queryByTestId('price-group-rate-change')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(t.rate), {
      target: { value: '120' },
    })
    expect(await screen.findByLabelText(t.rateChange.validFrom)).toBeInTheDocument()
    expect(screen.getByTestId('price-group-rate-impact')).toHaveTextContent('12 offene Positionen')
  })
})
