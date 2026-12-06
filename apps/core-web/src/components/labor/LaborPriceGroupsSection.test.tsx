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
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role as FixtureRole),
}))
vi.mock('@/api/labor', () => ({
  useLaborPriceGroups: () => ({ data: mocks.groups, isLoading: false }),
  useSaveLaborPriceGroup: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const t = deSettings.labor.priceGroups

describe('LaborPriceGroupsSection', () => {
  beforeEach(() => {
    mocks.role = 'OWNER'
    mocks.groups = []
    mocks.mutateAsync.mockReset()
  })

  it('lists groups with code, name and rate and marks inactive ones', () => {
    mocks.groups = [
      { id: 'g1', code: 'SYN-A', name: 'Synthetic A', hourly_rate: 95.5, is_active: true },
      { id: 'g2', code: 'SYN-B', name: 'Synthetic B', hourly_rate: 80, is_active: false },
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
    fireEvent.change(await screen.findByLabelText(t.code), { target: { value: 'SYN-A' } })
    fireEvent.change(screen.getByLabelText(t.name), { target: { value: 'Synthetic A' } })
    fireEvent.change(screen.getByLabelText(t.rate), { target: { value: '95,50' } })
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        id: undefined,
        data: { code: 'SYN-A', name: 'Synthetic A', hourly_rate: 95.5, is_active: true },
      }),
    )
    expect(await screen.findByText(t.errors.duplicate)).toBeInTheDocument()
  })
})
