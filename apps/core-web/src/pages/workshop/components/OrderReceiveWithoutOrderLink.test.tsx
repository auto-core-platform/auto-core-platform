import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { OrderReceiveWithoutOrderLink } from './OrderReceiveWithoutOrderLink'

const role = vi.hoisted(() => ({ current: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useAccess: () => forRole(role.current) }
})

const renderLink = (status: 'IN_PROGRESS' | 'INVOICED') =>
  render(
    <MemoryRouter>
      <OrderReceiveWithoutOrderLink order={{ id: 'ws-1', status }} />
    </MemoryRouter>,
  )

describe('OrderReceiveWithoutOrderLink (AUT-4595)', () => {
  it('opens the page with the open job preset', () => {
    role.current = 'ADMIN'
    renderLink('IN_PROGRESS')
    expect(screen.getByRole('link', { name: 'Ware ohne Bestellung' })).toHaveAttribute(
      'href',
      '/purchase-orders/without-order?workshopOrderId=ws-1',
    )
  })

  it('is missing for a billed job', () => {
    role.current = 'ADMIN'
    renderLink('INVOICED')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('is missing for a mechanic, who may not order', () => {
    role.current = 'TECH'
    expect(accessForRole('TECH').permissions.has('purchase.order.create')).toBe(false)
    renderLink('IN_PROGRESS')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
