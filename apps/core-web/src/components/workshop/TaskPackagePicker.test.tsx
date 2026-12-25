import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TaskPackagePicker } from './TaskPackagePicker'

const state = vi.hoisted(() => ({
  items: [] as unknown[],
  add: vi.fn(),
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/api/labor-packages', () => ({
  useApplicableLaborPackages: () => ({
    data: { pages: [{ items: state.items }] },
    isLoading: false,
    hasNextPage: state.hasNextPage,
    isFetchingNextPage: false,
    fetchNextPage: state.fetchNextPage,
  }),
  useAddTaskPackage: () => ({ mutateAsync: state.add, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: state.toast }))

afterEach(() => {
  cleanup()
  state.items = []
  state.hasNextPage = false
  state.fetchNextPage.mockReset()
  state.add.mockReset()
  state.toast.success.mockReset()
  state.toast.error.mockReset()
})

const open = () => {
  render(<TaskPackagePicker workshopOrderId="o1" taskId="t1" vehicleId="v1" disabled={false} />)
  fireEvent.click(screen.getByTestId('task-package-trigger-t1'))
}

describe('TaskPackagePicker', () => {
  it('shows the empty state when no package fits the vehicle', async () => {
    open()
    expect((await screen.findByText('Kein passendes Paket')).textContent).toBe('Kein passendes Paket')
  })

  it('loads more packages on request', async () => {
    state.hasNextPage = true
    open()
    fireEvent.click(await screen.findByText('Mehr laden'))
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('adds the chosen package and confirms', async () => {
    state.items = [{ package_id: 'p1', code: 'SVC', name: 'Service', version_id: 'v', version: 1, fixed_price_net: '99.00' }]
    state.add.mockResolvedValue({})
    open()
    fireEvent.click(await screen.findByText('Service'))
    await waitFor(() => expect(state.add).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith('Paket hinzugefügt'))
  })

  it('reports a failed add', async () => {
    state.items = [{ package_id: 'p1', code: 'SVC', name: 'Service', version_id: 'v', version: 1 }]
    state.add.mockRejectedValue(new Error('boom'))
    open()
    fireEvent.click(await screen.findByText('Service'))
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('Paket konnte nicht hinzugefügt werden'))
  })
})

describe('TaskPackagePicker locked', () => {
  it('renders nothing for a locked order', () => {
    render(<TaskPackagePicker workshopOrderId="o1" taskId="t1" vehicleId="v1" disabled />)
    expect(screen.queryByTestId('task-package-trigger-t1')).toBeNull()
  })
})
