import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { WorkshopOrder } from '@/api/types'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import { WorkshopOrderPeekContent, workshopOrderToListRow } from './WorkshopOrderPeekContent'

registerGermanUiForTests()

const others = deCommon.customerPhones.others

function renderPeek(further_phones: object[]) {
  const order = {
    id: 'wo-1',
    order_number: 'WO-1',
    createdAt: '2026-12-06T10:00:00.000Z',
    status: 'SCHEDULED',
    customer: { id: 'c1', first_name: 'Max', last_name: 'Muster', phone: '0664 1000001', further_phones },
  } as unknown as WorkshopOrder
  render(
    <WorkshopOrderPeekContent order={order} listRow={workshopOrderToListRow(order)} t={i18n.getFixedT('de', 'workshop')} />,
  )
}

describe('WorkshopOrderPeekContent phone numbers (AUT-4905)', () => {
  it('offers the other numbers of the customer as call links', () => {
    renderPeek([{ phone: '0316 555123', kind: 'WORK', note: null }])
    fireEvent.click(screen.getByRole('button', { name: others }))

    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('shows one number without an extra button, as before', () => {
    renderPeek([])

    expect(screen.getByTestId('peek-order-phone')).toHaveAttribute('href', 'tel:06641000001')
    expect(screen.queryByRole('button', { name: others })).not.toBeInTheDocument()
  })
})
