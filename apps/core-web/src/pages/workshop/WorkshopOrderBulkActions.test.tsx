import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { getSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { BulkServiceAdvisorDialog } from './BulkServiceAdvisorDialog'
import { useWorkshopOrderBulkActions } from './WorkshopOrderBulkActions'

registerGermanUiForTests()

type DialogProps = Parameters<typeof BulkServiceAdvisorDialog>[0]
const auth = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
const dialog = vi.hoisted(() => ({ props: null as unknown }))
const refresh = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('@/hooks/useInfiniteListRefresh', () => ({ useInfiniteListRefresh: () => ({ refresh }) }))
vi.mock('./BulkServiceAdvisorDialog', () => ({
  BulkServiceAdvisorDialog: (props: unknown) => {
    dialog.props = props
    return <div role="dialog" />
  },
}))

const copy = deWorkshop.serviceAdvisor.bulk
const controls = { clearSelection: vi.fn(), selectOnly: vi.fn() }
const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `o${index}`, orderNo: `WO-${index}`, serviceAdvisorId: 'e1' })) as WorkshopOrderListRow[]

function List({ selected }: { selected: WorkshopOrderListRow[] }) {
  const { bulkActions, dialog: open } = useWorkshopOrderBulkActions(undefined)
  return (
    <>
      {bulkActions ? bulkActions(selected, controls) : 'no selection'}
      {open}
    </>
  )
}

beforeEach(() => {
  auth.role = 'SALES'
  vi.clearAllMocks()
})

describe('workshop order bulk actions (AUT-4906)', () => {
  it('offers no selection without the right to read employees', () => {
    auth.role = 'ACCOUNTING'
    render(<List selected={rows(1)} />)
    expect(screen.getByText('no selection')).toBeInTheDocument()
  })

  it('opens the handover with the advisor of each order, from the bar and from Cmd+K', () => {
    const selected = rows(2)
    render(<List selected={selected} />)
    expect(screen.getByRole('button', { name: copy.action })).toBeEnabled()
    act(() => getSelectionPaletteSection()?.items[0].onSelect())
    expect((dialog.props as DialogProps).orders).toEqual(selected.map(({ id, orderNo, serviceAdvisorId }) => ({ id, orderNo, serviceAdvisorId })))
  })

  it('keeps only refused orders selected and reloads the list', () => {
    render(<List selected={rows(2)} />)
    fireEvent.click(screen.getByRole('button', { name: copy.action }))
    act(() => (dialog.props as DialogProps).onSaved(['o1']))
    expect(controls.selectOnly).toHaveBeenCalledWith(['o1'])
    act(() => (dialog.props as DialogProps).onSaved([]))
    expect(controls.clearSelection).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('names the limit instead of the action above 100 orders', () => {
    render(<List selected={rows(101)} />)
    expect(screen.getByText(copy.limit.replace('{{max}}', '100'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.action })).not.toBeInTheDocument()
  })
})
