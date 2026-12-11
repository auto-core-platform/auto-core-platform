import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import MechanicTyreReportPage from './MechanicTyreReportPage'

vi.mock('@/features/tyre-report/TyreMeasurementSection', () => ({
  TyreMeasurementSection: () => <div>tyre-section</div>,
}))

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/workshop/orders/:id" element={<MechanicTyreReportPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('MechanicTyreReportPage', () => {
  it('links back to the task when opened from a task', () => {
    renderAt('/workshop/orders/o1?taskId=t1')
    expect(screen.getByRole('link', { name: /Zurück zur Aufgabe/ })).toHaveAttribute('href', '/mechanic/tasks/t1')
    expect(screen.getByText('tyre-section')).toBeInTheDocument()
  })

  it('shows no back link without a task', () => {
    renderAt('/workshop/orders/o1')
    expect(screen.queryByRole('link')).toBeNull()
  })
})
