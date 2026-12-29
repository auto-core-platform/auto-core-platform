import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import * as workshopApi from '@/api/workshop'
import { useReopenCancelled } from './useReopenCancelledOrder'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/workshop')

const reopen = vi.fn()
const none = { bayName: null, appointmentPast: false, parts: [], estimateWithdrawn: false, customerNotified: false }

const run = async () => {
  const { result } = renderHook(() => useReopenCancelled())
  await result.current('wo-1')
}

describe('useReopenCancelled (AUT-4028)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workshopApi.useReopenCancelledOrder).mockReturnValue({ mutateAsync: reopen } as never)
  })

  it('confirms a clean reopen', async () => {
    reopen.mockResolvedValue({ conflicts: none })
    await run()

    expect(reopen).toHaveBeenCalledWith('wo-1')
    expect(toast.success).toHaveBeenCalledWith('Storno aufgehoben')
  })

  it('names every conflict in a warning that stays', async () => {
    reopen.mockResolvedValue({
      conflicts: {
        bayName: 'Lift 2',
        appointmentPast: true,
        parts: [{ description: 'Bremsbelagsatz', quantity: 2 }],
        estimateWithdrawn: true,
        customerNotified: true,
      },
    })
    await run()

    expect(toast.warning).toHaveBeenCalledWith('Storno aufgehoben – bitte prüfen', {
      description:
        'Platz Lift 2 belegt: neu einplanen · Termin liegt in der Vergangenheit · Nicht reserviert: 2 Bremsbelagsatz · KVA neu senden · Kunde hat die Absage erhalten',
      duration: Infinity,
      closeButton: true,
    })
  })

  it('reports a failed reopen', async () => {
    reopen.mockRejectedValue(new Error('Dieses Storno kann nicht aufgehoben werden.'))
    await run()

    expect(toast.error).toHaveBeenCalledWith('Aufheben fehlgeschlagen')
  })
})
