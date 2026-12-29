import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../../locales/en/workshop.json'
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
    render(<PartsSection partItems={lines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />)

    expect(screen.getAllByText('Requested')).toHaveLength(2)
    expect(screen.getByText('Staged')).toBeInTheDocument()
    expect(screen.queryByText(/€/)).not.toBeInTheDocument()
  })

  it('hides a leading "N/A · " on stored lines but keeps N/A mid-text', () => {
    const legacy = [
      { id: 'n1', type: 'PART', description: 'N/A · Seal', qty: 1, partExecutionStatus: 'REQUESTED' },
      { id: 'n2', type: 'PART', description: 'Filter N/A · front', qty: 1, partExecutionStatus: 'REQUESTED' },
    ] as React.ComponentProps<typeof PartsSection>['partItems']
    render(<PartsSection partItems={legacy} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />)

    expect(screen.getByText('Seal')).toBeInTheDocument()
    expect(screen.getByText('Filter N/A · front')).toBeInTheDocument()
  })

  it('names the tote on staged lines only', () => {
    render(
      <PartsSection partItems={lines} stagingToteCode="ZZ-TOTE-W1" isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />,
    )

    expect(screen.getAllByText('Tote ZZ-TOTE-W1')).toHaveLength(1)
  })

  it('shows no tote without a staging tote', () => {
    render(<PartsSection partItems={lines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />)

    expect(screen.queryByText(/^Tote /)).not.toBeInTheDocument()
  })

  it('shows the German labels', async () => {
    await changeUiLanguage('de')
    render(<PartsSection partItems={lines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />)

    expect(screen.getAllByText('Angefordert')).toHaveLength(2)
    expect(screen.getByText('Bereitgelegt')).toBeInTheDocument()
  })

  it('staged blocking line: no "Open", receive button hands the line id over', () => {
    const onReceivePart = vi.fn()
    const staged = [
      { id: 'l3', type: 'PART', description: 'Air filter', qty: 1, partExecutionStatus: 'STAGED', blocksCompletion: true },
    ] as React.ComponentProps<typeof PartsSection>['partItems']
    render(
      <PartsSection partItems={staged} isDone={false} blockedByParts onRequestPart={vi.fn()} onReceivePart={onReceivePart} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />,
    )

    expect(screen.getByText('Staged')).toBeInTheDocument()
    expect(screen.queryByText('Open')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Parts received: Air filter' }))
    expect(onReceivePart).toHaveBeenCalledWith('l3')
  })

  describe('receive all (AUT-2308)', () => {
    const staged = (ids: string[]) =>
      ids.map((id) => ({ id, type: 'PART', description: `Part ${id}`, qty: 1, partExecutionStatus: 'STAGED', blocksCompletion: true })) as React.ComponentProps<typeof PartsSection>['partItems']
    const renderStaged = (ids: string[], onReceiveAll = vi.fn(), receivingAll = false) =>
      render(
        <PartsSection partItems={staged(ids)} isDone={false} blockedByParts onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onReceiveAll={onReceiveAll} receivingAll={receivingAll} onCancelRequest={vi.fn()} cancelingLineId={null} />,
      )

    it('two or more staged lines: one 44px button books all in one tap', () => {
      const onReceiveAll = vi.fn()
      renderStaged(['a', 'b', 'c'], onReceiveAll)
      const button = screen.getByRole('button', { name: /^Receive all parts/ })
      expect(button).toHaveTextContent('Receive all parts (3)')
      expect(button.className).toContain('min-h-11')
      fireEvent.click(button)
      expect(onReceiveAll).toHaveBeenCalledTimes(1)
    })

    it('a single staged line keeps only the per-line button', () => {
      renderStaged(['a'])
      expect(screen.queryByRole('button', { name: /^Receive all parts/ })).not.toBeInTheDocument()
    })

    it('is disabled while the request runs', () => {
      renderStaged(['a', 'b'], vi.fn(), true)
      expect(screen.getByRole('button', { name: /^Receive all parts/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Parts received: Part a' })).toBeDisabled()
    })
  })

  it('pending line shows one status (warning tone, no "Open") and offers no receive button; issued line shows Issued', () => {
    const mixed = [
      { id: 'l1', type: 'PART', description: 'Oil filter', qty: 1, partExecutionStatus: 'PENDING_PICK', blocksCompletion: true },
      { id: 'l4', type: 'PART', description: 'Brake pads', qty: 1, partExecutionStatus: 'CONSUMED', blocksCompletion: false },
    ] as React.ComponentProps<typeof PartsSection>['partItems']
    render(
      <PartsSection partItems={mixed} isDone={false} blockedByParts onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />,
    )

    expect(screen.queryByText('Open')).not.toBeInTheDocument()
    expect(screen.getByText('Requested')).toHaveClass('text-warning')
    expect(screen.getAllByText(/Requested|Staged|Issued|Cancelled/)).toHaveLength(2)
    expect(screen.getByText('Issued')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Parts received/ })).not.toBeInTheDocument()
  })

  const line = (id: string, partExecutionStatus: string) => ({
    id,
    type: 'PART',
    description: `Part ${id}`,
    qty: 1,
    partExecutionStatus,
    blocksCompletion: true,
  })
  it.each([
    ['only staged', [line('a', 'STAGED')], /Confirm staged parts/],
    ['only pending', [line('a', 'PENDING_PICK')], /Inform the parts desk/],
    ['staged and pending', [line('a', 'STAGED'), line('b', 'PENDING_PICK')], /Inform the parts desk/],
  ])('blocked hint matches the blockers: %s', (_name, items, expected) => {
    render(
      <PartsSection
        partItems={items as React.ComponentProps<typeof PartsSection>['partItems']}
        isDone={false}
        blockedByParts
        onRequestPart={vi.fn()}
        onReceivePart={vi.fn()}
        receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Note on open parts' }))
    expect(screen.getByText(expected)).toBeInTheDocument()
  })
})

describe('PartsSection partly staged lines (AUT-4106)', () => {
  type Items = React.ComponentProps<typeof PartsSection>['partItems']
  const partial = (patch: Record<string, unknown> = {}) =>
    [{ id: 'p1', type: 'PART', description: 'Brake pads', qty: 3, stagedQty: 1, unit: 'pcs', partExecutionStatus: 'PENDING_PICK', blocksCompletion: true, ...patch }] as Items
  const renderParts = (items: Items, props: Partial<React.ComponentProps<typeof PartsSection>> = {}) =>
    render(
      <PartsSection partItems={items} stagingToteCode="VIE-TOTE-12" isDone={false} blockedByParts onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} {...props} />,
    )

  it('WHEN 1 of 3 lies ready THEN quantity and tote are named and one tap receives it (DE)', async () => {
    await changeUiLanguage('de')
    const onReceivePart = vi.fn()
    renderParts(partial(), { onReceivePart })

    expect(screen.getByText('1 von 3 bereit in VIE-TOTE-12')).toBeInTheDocument()
    expect(screen.getByText('Angefordert')).toBeInTheDocument()
    const button = await screen.findByRole('button', { name: '1 Stk. erhalten: Brake pads' })
    expect(button).toHaveTextContent('1 Stk. erhalten')
    expect(button.className).toContain('min-h-11')
    fireEvent.click(button)
    expect(onReceivePart).toHaveBeenCalledWith('p1')
  })

  it('WHEN 1 was already issued THEN ready is counted against the open rest, also without a tote (EN)', async () => {
    await changeUiLanguage('en')
    renderParts(partial({ consumedQty: 1 }), { stagingToteCode: null })

    expect(screen.getByText('1 of 2 ready')).toBeInTheDocument()
  })

  it('WHEN nothing lies ready THEN there is no quantity, tote or receive button', async () => {
    await changeUiLanguage('en')
    renderParts(partial({ stagedQty: undefined }))

    expect(screen.queryByText(/ready/)).not.toBeInTheDocument()
    expect(screen.queryByText(/VIE-TOTE-12/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /received/i })).not.toBeInTheDocument()
  })

  it('WHEN the task is done THEN a ready part offers no receive button', async () => {
    await changeUiLanguage('en')
    renderParts(partial(), { isDone: true })

    expect(screen.queryByRole('button', { name: /received/i })).not.toBeInTheDocument()
  })

  it('counts partly staged lines for "Receive all", as the server books them too', async () => {
    await changeUiLanguage('en')
    const items = [...partial(), ...partial({ id: 'p2', qty: 1, partExecutionStatus: 'STAGED' })] as Items
    renderParts(items, { onReceiveAll: vi.fn() })

    expect(screen.getByRole('button', { name: 'Receive all parts (2)' })).toBeInTheDocument()
  })
})

describe('PartsSection every part status has a label and tone (AUT-1480)', () => {
  const statuses = ['PENDING_PICK', 'STAGED', 'CONSUMED', 'CANCELLED'] as const
  const props = { isDone: false, blockedByParts: false, onRequestPart: vi.fn(), onReceivePart: vi.fn(), receivingLineId: null, onCancelRequest: vi.fn(), cancelingLineId: null }
  type Items = React.ComponentProps<typeof PartsSection>['partItems']

  it('has DE/EN labels in the mechanic parts card', () => {
    expect(Object.keys(deWorkshop.mechanic.taskDetail.parts.status)).toEqual(expect.arrayContaining([...statuses]))
    expect(Object.keys(enWorkshop.mechanic.taskDetail.parts.status)).toEqual(expect.arrayContaining([...statuses]))
  })

  it('renders no "Unknown" badge for any status, with a line-through for cancelled', async () => {
    await changeUiLanguage('en')
    const items = [
      ...statuses.map((status) => ({ id: status, type: 'PART', description: `Part ${status}`, qty: 1, partExecutionStatus: status })),
      { id: 'free', type: 'PART', description: 'Free text', qty: 1, partExecutionStatus: null },
    ] as Items
    render(<PartsSection partItems={items} {...props} />)

    expect(screen.queryByText(/unknown/i)).not.toBeInTheDocument()
    expect(screen.getByText('Cancelled')).toHaveClass('line-through')
    expect(screen.getByText('Requested')).toHaveClass('text-warning')
    expect(screen.getByText('Staged')).toHaveClass('text-success')
    expect(screen.getByText('Issued')).toHaveClass('text-muted-foreground')
    expect(screen.queryByText('No status')).not.toBeInTheDocument()
    expect(screen.getAllByText(/Requested|Staged|Issued|Cancelled/)).toHaveLength(statuses.length)
  })

  it('offers "Cancel request" only on open free-text requests and hands the line id over', async () => {
    await changeUiLanguage('en')
    const onCancelRequest = vi.fn()
    render(
      <PartsSection
        partItems={lines}
        isDone={false}
        blockedByParts
        onRequestPart={vi.fn()}
        onReceivePart={vi.fn()}
        receivingLineId={null}
        onCancelRequest={onCancelRequest}
        cancelingLineId={null}
      />,
    )

    const buttons = screen.getAllByRole('button', { name: /^Cancel request/ })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    expect(onCancelRequest).toHaveBeenCalledWith('l2')
  })
})

describe('PartsSection quantity format (AUT-2321)', () => {
  const qtyLines = [
    { id: 'q1', type: 'PART', description: 'Oil', qty: 4.5, partExecutionStatus: 'REQUESTED' },
    { id: 'q2', type: 'PART', description: 'Filter', qty: 2, partExecutionStatus: 'REQUESTED' },
    { id: 'q3', type: 'PART', description: 'Bulk', qty: 1000, partExecutionStatus: 'REQUESTED' },
  ] as React.ComponentProps<typeof PartsSection>['partItems']
  const renderQty = () =>
    render(<PartsSection partItems={qtyLines} isDone={false} blockedByParts={false} onRequestPart={vi.fn()} onReceivePart={vi.fn()} receivingLineId={null} onCancelRequest={vi.fn()} cancelingLineId={null} />)

  it('DE: decimal comma, no trailing zeros, thousands grouped', async () => {
    await changeUiLanguage('de')
    renderQty()
    expect(screen.getByText('Menge 4,5')).toBeInTheDocument()
    expect(screen.getByText('Menge 2')).toBeInTheDocument()
    expect(screen.getByText('Menge 1.000')).toBeInTheDocument()
  })

  it('EN: decimal point', async () => {
    await changeUiLanguage('en')
    renderQty()
    expect(screen.getByText('qty 4.5')).toBeInTheDocument()
    expect(screen.getByText('qty 2')).toBeInTheDocument()
    expect(screen.getByText('qty 1,000')).toBeInTheDocument()
  })
})
