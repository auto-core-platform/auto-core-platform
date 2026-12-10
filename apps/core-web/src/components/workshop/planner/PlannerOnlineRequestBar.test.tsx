import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { PlannerOnlineRequestBar } from './PlannerOnlineRequestBar'

const request = {
  requestId: 'req-1',
  bayId: 'bay-1',
  customerName: 'Klaus Kombi',
  start: '2026-12-09T07:00:00.000Z',
  end: '2026-12-09T09:00:00.000Z',
}
const bays = [{ id: 'bay-1', name: 'Bühne 1' }]

function renderBar(requests: (typeof request)[]) {
  return render(
    <MemoryRouter>
      <PlannerOnlineRequestBar requests={requests} bays={bays} timezone="Europe/Vienna" />
    </MemoryRouter>,
  )
}

describe('PlannerOnlineRequestBar', () => {
  it('WHEN an online request holds a bay THEN it is marked with name, bay, time and links the request', () => {
    renderBar([request])

    const entry = screen.getByTestId('planner-online-request-req-1')
    expect(entry).toHaveTextContent('Online-Anfrage (Klaus Kombi)')
    expect(entry).toHaveTextContent('Bühne 1')
    expect(entry).toHaveTextContent('08:00–10:00')
    expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('/workshop/booking-requests?action='))
  })

  it('WHEN no request holds a bay THEN nothing is rendered', () => {
    renderBar([])

    expect(screen.queryByTestId('planner-online-requests')).toBeNull()
  })
})
