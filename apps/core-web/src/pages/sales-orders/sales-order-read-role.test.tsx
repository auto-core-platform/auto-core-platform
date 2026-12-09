import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import { createSalesOrderInvoiceAction } from '@/features/actions/sales-order-row-actions'
import { canCreateSalesOrder, canInvoiceSalesOrder } from '@/features/actions/action-role-predicates'
import { getGlobalSearchQuickActionSections } from '@/components/global-search/global-search-quick-actions-data'
import { SalesOrderNotesCard } from './sales-order-detail-sections'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useRetryAccess: () => vi.fn(), useAccess: () => mocks.access }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('sales orders read-only role (AUT-1615)', () => {
  it('ACCOUNTING may neither create nor invoice; SALES and ADMIN may', () => {
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      expect(canCreateSalesOrder(accessForRole(role))).toBe(false)
      expect(canInvoiceSalesOrder(accessForRole(role))).toBe(false)
    }
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(canCreateSalesOrder(accessForRole(role))).toBe(true)
      expect(canInvoiceSalesOrder(accessForRole(role))).toBe(true)
    }
  })

  it('invoice action is hidden for ACCOUNTING', () => {
    const action = createSalesOrderInvoiceAction(((k: string) => k) as never)
    expect(action.isAllowed?.(accessForRole('ACCOUNTING'))).toBe(false)
    expect(action.isAllowed?.(accessForRole('SALES'))).toBe(true)
  })

  it('Cmd+K offers no new sales order to ACCOUNTING', () => {
    const hrefs = (role: 'ACCOUNTING' | 'SALES') =>
      getGlobalSearchQuickActionSections(null, accessForRole(role)).flatMap((s) => s.items.map((i) => i.href))
    expect(hrefs('ACCOUNTING')).not.toContain('/sales-orders/new')
    expect(hrefs('SALES')).toContain('/sales-orders/new')
  })

  it('/sales-orders/new closes to no-access for ACCOUNTING', () => {
    mocks.access = accessForRole('ACCOUNTING')
    render(
      <RequirePermission anyOf={['sales.order.create']}>
        <p>form</p>
      </RequirePermission>,
    )
    expect(screen.queryByText('form')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
  })

  it('notes card read-only shows text without an edit control', () => {
    render(<SalesOrderNotesCard notes="Kundennotiz" readOnly onSave={vi.fn()} />)
    expect(screen.getByText('Kundennotiz')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'orders.detail.notesAria' })).not.toBeInTheDocument()
  })
})
