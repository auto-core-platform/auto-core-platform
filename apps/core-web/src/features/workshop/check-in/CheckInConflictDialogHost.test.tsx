import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { CheckInConflictDialogHost } from './CheckInConflictDialogHost'
import type { CheckInDraftSnapshot } from './check-in-draft'

const record = {
  id: 'check-in-1', workshop_order_id: 'order-1', status: 'DRAFT', revision: 99, odometer: 89000, fuel_level: 60,
  condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
  damage_markers_json: [], items_left: '', key_count: 0, warning_lights: [],
}
const text = deWorkshop.checkIn.offline.conflict

/** The page with its dialog; `answer` lets the server reply to the reload. */
function show() {
  let answer = () => {}
  const refetch = vi.fn(() => new Promise((resolve) => { answer = () => resolve({ data: record }) }))
  const replaceDraft = vi.fn()
  const discardLocalDraft = vi.fn(async () => undefined)
  function Host() {
    const [open, setOpen] = useState(true)
    return (
      <CheckInConflictDialogHost
        open={open}
        completedRemotely={false}
        orderId="order-1"
        localDraftRef={{ current: { odometer: 88100 } as CheckInDraftSnapshot }}
        checkInQuery={{ refetch } as never}
        replaceDraft={replaceDraft}
        restoreLocalDraft={vi.fn()}
        offline={{ discardLocalDraft, markDraftSynced: vi.fn(), pendingPhotoIds: vi.fn(async () => []) }}
        onClose={() => setOpen(false)}
      />
    )
  }
  render(<Host />)
  return { replaceDraft, discardLocalDraft, answer: () => answer() }
}

afterEach(() => vi.restoreAllMocks())

describe('CheckInConflictDialogHost', () => {
  it('holds the page until the server version is in the draft, so nothing typed meanwhile is overwritten', async () => {
    const { replaceDraft, discardLocalDraft, answer } = show()
    fireEvent.click(screen.getByRole('button', { name: text.keepServer }))

    expect(screen.getByTestId('check-in-conflict-dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text.keepServer })).toBeDisabled()
    expect(replaceDraft).not.toHaveBeenCalled()

    answer()
    await waitFor(() => expect(screen.queryByTestId('check-in-conflict-dialog')).not.toBeInTheDocument())
    expect(replaceDraft).toHaveBeenCalledWith(expect.objectContaining({ odometer: 89000 }), 99)
    expect(discardLocalDraft).toHaveBeenCalledTimes(1)
  })

  it('does not hold the page offline, where the server version only comes with the network', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    show()
    fireEvent.click(screen.getByRole('button', { name: text.keepServer }))
    expect(screen.queryByTestId('check-in-conflict-dialog')).not.toBeInTheDocument()
  })
})
