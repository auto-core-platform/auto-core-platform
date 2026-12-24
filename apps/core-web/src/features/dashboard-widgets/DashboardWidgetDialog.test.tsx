import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

describe('DashboardWidgetDialog input while data still loads', () => {
  const dialog = (open: boolean, href: string) => (
    <DashboardWidgetDialog open={open} onOpenChange={vi.fn()} source={DASHBOARD_WIDGET_SOURCE_CUSTOMERS} href={href} onSubmit={vi.fn()} />
  )
  const nameField = () => screen.getByLabelText<HTMLInputElement>('Widget-Name')

  it('WHEN the suggestion changes after the name was typed THEN the typed name stays until the dialog opens again', () => {
    const { rerender } = render(dialog(true, '/customers'))
    const suggestion = nameField().value
    fireEvent.change(nameField(), { target: { value: 'Stammkunden' } })

    rerender(dialog(true, '/customers?search=klaus'))
    expect(nameField()).toHaveValue('Stammkunden')

    rerender(dialog(false, '/customers'))
    rerender(dialog(true, '/customers'))
    expect(nameField()).toHaveValue(suggestion)
  })

  it('WHEN only the display type was changed THEN the suggested name still follows late data', () => {
    const choose = (option: string) => {
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Anzeigeart' }), { key: 'Enter' })
      fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
    }
    const { rerender } = render(dialog(true, '/customers'))
    choose('Kennzahl')

    rerender(dialog(true, '/customers?search=klaus'))
    expect(screen.getByRole('combobox', { name: 'Anzeigeart' })).toHaveTextContent('Kennzahl')
    expect(nameField().value).toContain('klaus')

    const metricName = nameField().value
    choose('Liste')
    expect(nameField().value).not.toBe(metricName)
    expect(nameField().value).toContain('klaus')
  })

  it('WHEN nothing was typed yet THEN the suggestion still follows the list filter', () => {
    const { rerender } = render(dialog(true, '/customers'))
    rerender(dialog(true, '/customers?search=klaus'))
    expect(nameField().value).toContain('klaus')
  })
})
