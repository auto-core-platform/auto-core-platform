import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { getSelectionPaletteSections } from '@/features/actions/selection-palette-store'
import { changeUiLanguage } from '@/lib/i18n'
import { OrderToteSlipLink } from './OrderToteSlipLink'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const order = (over: object = {}, stagedQty = 2) =>
  ({
    id: 'order-1',
    status: 'IN_PROGRESS',
    stagingLocationId: 'tote-1',
    tasks: [
      {
        id: 'task-1',
        title: 'Service',
        lineItems: [{ id: 'l1', type: 'PART', catalogItemId: 'c', itemNo: 'P-1', description: 'Ölfilter', qty: 2, pickedQty: 2, stagedQty, consumedQty: 2 - stagedQty }],
      },
    ],
    ...over,
  }) as unknown as WorkshopOrder

function renderLink(value: WorkshopOrder) {
  render(
    <MemoryRouter>
      <OrderToteSlipLink order={value} />
    </MemoryRouter>,
  )
}

describe('OrderToteSlipLink (AUT-4092)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('links the slip while the order has a box with parts', () => {
    renderLink(order())

    expect(screen.getByRole('link', { name: 'Zettel drucken' })).toHaveAttribute(
      'href',
      '/workshop/pick-list/order-1/tote-slip',
    )
  })

  it.each([
    ['has no box', order({ stagingLocationId: null })],
    ['had all its parts taken out', order({}, 0)],
    ['is cancelled', order({ status: 'CANCELLED' })],
    ['was stopped', order({ aborted_at: '2026-03-01T08:00:00.000Z' })],
  ])('offers nothing when the order %s', (_case, value) => {
    renderLink(value)

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(getSelectionPaletteSections()).toEqual([])
  })

  it('offers the slip in Cmd+K while the button is shown', () => {
    renderLink(order())

    expect(getSelectionPaletteSections()).toMatchObject([
      { heading: 'Behälterzettel', items: [{ id: 'workOrder.toteSlip', label: 'Zettel drucken' }] },
    ])

    cleanup()
    expect(getSelectionPaletteSections()).toEqual([])
  })
})
