import { useState } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as client from '@/api/client'
import { accountingExportKeys } from '@/api/useAccountingExports'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import { AccountingAllocationBackfillDialog, type BackfillTarget } from './accounting-allocation-backfill-dialog'

registerGermanUiForTests()

vi.mock('@/api/client')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = deFinance.accountingExportReadiness.missingAccount
const LINE = { itemId: 'item-2', lineNumber: 2, description: 'Sonderleistung', taxRate: '20.00', suggestedRevenueAccount: '8400' }

/** Stands for the readiness list, which covers the whole month: its reload after the save never ends. */
function SlowReadiness({ load }: { load: () => Promise<string> }) {
  useQuery({ queryKey: [...accountingExportKeys.all, 'readiness-under-test'], queryFn: load })
  return null
}

function Harness() {
  const [target, setTarget] = useState<BackfillTarget | null>({ id: 'inv-77', number: 'RE-2026-0077' })
  return <AccountingAllocationBackfillDialog target={target} onClose={() => setTarget(null)} />
}

describe('AccountingAllocationBackfillDialog (AUT-2899)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('closes and confirms the save although the reloaded dialog has no line left', async () => {
    let saved = false
    vi.mocked(client.fetchWithAuth).mockImplementation(async (_url, init) => {
      if (init?.method === 'POST') saved = true
      return new Response(JSON.stringify({ debtorAccountConfigured: true, lines: saved ? [] : [LINE] }), { status: 200 })
    })
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('first')
      .mockReturnValue(new Promise<string>(() => {}))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SlowReadiness load={load} />
        <Harness />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: texts.action }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(texts.saved))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
