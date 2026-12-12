import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DASHBOARD_WIDGET_SOURCE_CUSTOMERS } from '@/features/dashboard-widgets/sources'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'
import { DashboardWidgetDialog } from './DashboardWidgetDialog'

afterEach(cleanup)

const metricWidget: DashboardWidget = {
  id: 'm1',
  name: 'Kunden Gesamt',
  sourceKey: 'customers',
  sourceLabel: 'Kunden',
  href: '/customers',
  displayType: 'metric',
  metricCalculation: 'count',
  createdAt: '2026-10-01T00:00:00.000Z',
}

function renderDialog(widget?: DashboardWidget) {
  return render(
    <DashboardWidgetDialog open onOpenChange={vi.fn()} source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} widget={widget} onSubmit={vi.fn()} />,
  )
}

describe('DashboardWidgetDialog wording (AUT-1263)', () => {
  it('WHEN the add dialog opens THEN it speaks of a list with current filters, not a saved filter', () => {
    renderDialog()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAccessibleDescription(
      'Legen Sie fest, wie diese Liste (mit den aktuellen Filtern) auf dem Dashboard erscheinen soll.',
    )
    expect(dialog.textContent ?? '').not.toMatch(/gespeicherte/i)
  })

  it('WHEN a count metric is shown in the dialog THEN the calculation reads "Anzahl" without "Positionen"', () => {
    renderDialog(metricWidget)

    const calculation = screen.getByRole('combobox', { name: /Berechnen/ })
    expect(calculation).toHaveTextContent('Anzahl')
    expect(screen.getByRole('dialog').textContent ?? '').not.toMatch(/Positionen/)
  })
})
