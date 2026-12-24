import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DataImportRestoreDialog } from './data-import-restore-dialog'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const preview = {
  legal_entity_name: 'Muster GmbH',
  current: { run_id: 'run-2', as_of: '2026-10-02', count: 1, remaining_amount: '5.00' },
  previous: { run_id: 'run-1', as_of: '2026-10-01', count: 3, remaining_amount: '88.00' },
}

describe('DataImportRestoreDialog', () => {
  afterEach(cleanup)

  it('closes after a restore without asking for the preview of the replaced job again', async () => {
    let previewRequests = 0
    fetchWithAuth.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return Promise.resolve(Response.json(preview))
      previewRequests += 1
      return Promise.resolve(
        previewRequests === 1
          ? Response.json(preview)
          : Response.json({ code: 'IMPORT_SNAPSHOT_NOT_CURRENT' }, { status: 409 }),
      )
    })
    const onClose = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DataImportRestoreDialog jobId="job-1" onClose={onClose} />
      </QueryClientProvider>,
    )

    await screen.findByTestId('restore-previous')
    fireEvent.click(screen.getByTestId('restore-submit-button'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(previewRequests).toBe(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
