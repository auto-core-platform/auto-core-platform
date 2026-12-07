import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { LaborOperationsSection } from './LaborOperationsSection'

const mocks = vi.hoisted(() => ({
  role: 'OWNER' as string,
  operations: [] as Array<Record<string, unknown>>,
  isError: false,
  save: vi.fn(),
  bulk: vi.fn(),
  reset: vi.fn(),
  bulkData: undefined as undefined | Record<string, unknown>,
  filters: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as FixtureRole) }))
vi.mock('@/api/labor', () => ({
  LABOR_OPERATIONS_PAGE_SIZE: 25,
  flattenLaborCategories: () => [{ id: 'c1', name: 'Bremsen' }],
  useLaborCategories: () => ({ data: undefined }),
  useLaborOperations: (filter: Record<string, unknown>) => {
    mocks.filters.push(filter)
    return { data: { data: mocks.operations, meta: { total: mocks.operations.length } }, isLoading: false, isError: mocks.isError, refetch: vi.fn() }
  },
  useSaveLaborOperation: () => ({ mutateAsync: mocks.save, isPending: false }),
  useBulkLaborRate: () => ({
    mutate: mocks.bulk,
    mutateAsync: mocks.save,
    reset: mocks.reset,
    data: mocks.bulkData,
    isPending: false,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const t = deSettings.labor.workValues

const op = { id: 'o1', code: 'BRK-003', description: 'Bremsbeläge', standardAw: 1.5, hourlyRate: 95, categoryId: null, isActive: true }

describe('LaborOperationsSection', () => {
  beforeEach(() => {
    mocks.role = 'OWNER'
    mocks.operations = [op, { ...op, id: 'o2', code: 'BRK-004', isActive: false }]
    mocks.isError = false
    mocks.save.mockReset()
    mocks.bulk.mockReset()
    mocks.bulkData = undefined
    mocks.filters = []
  })

  it('lists operations with AW and rate and marks inactive ones', () => {
    render(<LaborOperationsSection />)
    const rows = screen.getAllByTestId('labor-operation-row')
    expect(rows[0]).toHaveTextContent('BRK-003 · Bremsbeläge')
    expect(rows[0]).toHaveTextContent('95,00')
    expect(rows[1]).toHaveTextContent(t.inactive)
  })

  it('shows empty and error states', () => {
    mocks.operations = []
    const { unmount } = render(<LaborOperationsSection />)
    expect(screen.getByText(t.empty)).toBeInTheDocument()
    unmount()
    mocks.isError = true
    render(<LaborOperationsSection />)
    expect(screen.getByRole('button', { name: t.retry })).toBeInTheDocument()
  })

  it('renders nothing for roles without labor.operation.manage', () => {
    mocks.role = 'TECH'
    const { container } = render(<LaborOperationsSection />)
    expect(container).toBeEmptyDOMElement()
  })

  it('passes the search term to the query', () => {
    render(<LaborOperationsSection />)
    fireEvent.change(screen.getByLabelText(t.searchAria), { target: { value: 'BRK' } })
    expect(mocks.filters.at(-1)).toMatchObject({ search: 'BRK', page: 1 })
  })

  it('validates before saving and saves a new rate on edit', async () => {
    render(<LaborOperationsSection />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t.add) }))
    fireEvent.click(await screen.findByRole('button', { name: t.save }))
    expect(await screen.findByText(t.errors.code)).toBeInTheDocument()
    expect(mocks.save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t.cancel }))

    mocks.save.mockResolvedValue({})
    fireEvent.click(screen.getAllByRole('button', { name: t.editAria.replace('{{code}}', 'BRK-003') })[0])
    fireEvent.change(await screen.findByLabelText(t.rate), { target: { value: '105' } })
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        id: 'o1',
        data: expect.objectContaining({ code: 'BRK-003', hourlyRate: 105, standardAw: 1.5 }),
      }),
    )
  })

  it('shows a duplicate code error on 409', async () => {
    mocks.save.mockRejectedValue({ status: 409 })
    render(<LaborOperationsSection />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t.add) }))
    fireEvent.change(await screen.findByLabelText(t.code), { target: { value: 'BRK-003' } })
    fireEvent.change(screen.getByLabelText(t.description), { target: { value: 'Bremsbeläge' } })
    fireEvent.change(screen.getByLabelText(t.aw), { target: { value: '1,5' } })
    fireEvent.change(screen.getByLabelText(t.rate), { target: { value: '95' } })
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    expect(await screen.findByText(t.errors.duplicate)).toBeInTheDocument()
  })

  it('requests a dry-run preview for the entered rate and shows the count', async () => {
    mocks.bulkData = { count: 143, changedCount: 143, applied: false }
    render(<LaborOperationsSection />)
    fireEvent.click(screen.getByRole('button', { name: t.bulk.open }))
    fireEvent.change(await screen.findByLabelText(t.bulk.rate), { target: { value: '105' } })
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalledWith(expect.objectContaining({ hourlyRate: 105, dryRun: true })))
    expect(screen.getByTestId('labor-bulk-preview')).toHaveTextContent('143 Positionen, 143 ändern sich auf € 105,00')
  })
})
