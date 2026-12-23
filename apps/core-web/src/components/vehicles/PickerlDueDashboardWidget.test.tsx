import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import * as vehiclesApi from '@/api/vehicles'
import { PickerlDueDashboardWidget } from './PickerlDueDashboardWidget'

vi.mock('@/api/vehicles')
// AUT-2866: the site scope note is covered by SiteScopeNote.test.tsx.
vi.mock('@/features/site-scope/SiteScopeNote', () => ({ SiteScopeNote: () => null, ListSiteScopeNote: () => null }))

function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}{location.search}</span>
}

function renderWidget() {
  return render(
    <MemoryRouter><PickerlDueDashboardWidget /></MemoryRouter>,
  )
}

describe('PickerlDueDashboardWidget (one card, 30/60/90)', () => {
  // Regression: the count was replaced by a rotating spinner while loading.
  it('WHEN the Pickerl due count is loading THEN a Skeleton is shown instead of a spinner', async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>)
    const { container, findByText } = renderWidget()

    await findByText(/Pickerl fällig$|Pickerl due$/)
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(container.querySelector('.animate-spin')).toBeNull()
  })

  it('shows the total of the due list once loaded', async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: { meta: { total: 7 } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>)
    const { container, findAllByText } = renderWidget()

    expect(await findAllByText('7')).toHaveLength(3)
    expect(container.querySelector('.animate-pulse')).toBeNull()
  })

  // AUT-1261: the card is a real link, reachable with Tab and opened with Enter.
  it('WHEN the Pickerl card is focused THEN it is a real focusable link that opens the filtered list (Tab/Enter: e2e)', async () => {
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: { meta: { total: 7 } },
      isLoading: false,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>)
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <PickerlDueDashboardWidget />
        <LocationProbe />
      </MemoryRouter>,
    )

    const link = await screen.findByRole('link', { name: /30/ })
    expect(link).toHaveAttribute('href', '/vehicles/pickerl-due?filter_window=30')
    link.focus()
    expect(link).toHaveFocus()
    expect(link.tabIndex).toBe(0)
    fireEvent.click(link)
    expect(screen.getByTestId('location')).toHaveTextContent('/vehicles/pickerl-due?filter_window=30')
  })

  it('WHEN the Pickerl count fails THEN an error with a retry button outside the link is shown, never 0', async () => {
    const refetch = vi.fn()
    vi.mocked(vehiclesApi.usePickerlDueList).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    } as unknown as ReturnType<typeof vehiclesApi.usePickerlDueList>)
    renderWidget()

    const [retry, ...others] = await screen.findAllByRole('button')
    expect(others).toHaveLength(2)
    expect(retry.closest('a')).toBeNull()
    expect(screen.queryByText('0')).toBeNull()
    fireEvent.click(retry)
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
