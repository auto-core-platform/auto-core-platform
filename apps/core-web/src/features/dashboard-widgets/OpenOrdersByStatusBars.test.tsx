import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { WidgetBody } from './DashboardWidgetBodies'
import { OPEN_ORDERS_BY_STATUS_HREF, isOpenOrdersByStatusWidget, orderStatusListHref } from './open-orders-by-status'
import { withCurrentTemplateHref } from './default-widget-templates'
import { dashboardWidgetSourcesByKey } from './sources'
import type { DashboardWidget } from './types'

registerGermanUiForTests()

afterEach(cleanup)

const WIDGET: DashboardWidget = {
  id: 'w',
  name: 'workshopByStatus',
  sourceKey: 'workshop-orders',
  sourceLabel: 'workshop-orders',
  href: OPEN_ORDERS_BY_STATUS_HREF,
  displayType: 'donut',
  groupByField: 'status',
  createdAt: '2026-10-01T00:00:00.000Z',
}

const renderBars = (statuses: string[]) =>
  render(
    <MemoryRouter>
      <WidgetBody
        widget={WIDGET}
        source={dashboardWidgetSourcesByKey['workshop-orders']}
        data={{ rows: statuses.map((status) => ({ status })), total: statuses.length, fetchedCount: statuses.length, hasClientFilters: false, unsupportedFilters: [] }}
      />
    </MemoryRouter>,
  )

describe('open orders by status (AUT-2863)', () => {
  it('WHEN orders are open THEN each status is a link named with status and count, in workflow order', () => {
    renderBars(['COMPLETED', 'INTAKE', 'SCHEDULED', 'INTAKE'])
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Geplant 1', 'Annahme 2', 'In Bearbeitung 0', 'Abgeschlossen 1'])
    expect(screen.getByRole('link', { name: 'Annahme 2' })).toHaveAttribute('href', '/workshop/orders?filter_status=INTAKE')
  })

  it.each(['workshopByStatus', 'Aufträge nach Status', 'Orders by status'])(
    'WHEN the role default "%s" was stored with the bare list link THEN it is narrowed to open orders',
    (name) => {
      const upgraded = withCurrentTemplateHref({ ...WIDGET, name, href: '/workshop/orders' })
      expect(upgraded.href).toBe(OPEN_ORDERS_BY_STATUS_HREF)
      expect(isOpenOrdersByStatusWidget(upgraded)).toBe(true)
    },
  )

  it('WHEN a member made their own status donut over all orders THEN it stays as it is', () => {
    const own = { ...WIDGET, name: 'Werkstattaufträge nach Status', href: '/workshop/orders' }
    expect(withCurrentTemplateHref(own)).toBe(own)
    expect(isOpenOrdersByStatusWidget(own)).toBe(false)
  })

  it('WHEN the widget link carries a search THEN the status link keeps it', () => {
    expect(orderStatusListHref(`${OPEN_ORDERS_BY_STATUS_HREF}&search=golf`, 'INTAKE')).toBe('/workshop/orders?search=golf&filter_status=INTAKE')
  })
})
