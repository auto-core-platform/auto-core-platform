import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { TyreSet } from '@/api/tyre-storage'

import { TyreSetFeeAction } from './TyreSetFeeAction'

const stored = {
  id: 'set-1',
  label: 'Winter',
  status: 'IN_STORAGE',
  storageFeePeriod: '2026-W',
} as TyreSet

function renderAction(tyreSet: TyreSet) {
  render(
    <MemoryRouter>
      <TyreSetFeeAction tyreSet={tyreSet} access={accessForRole('ADMIN')} />
    </MemoryRouter>,
  )
  return screen.queryByRole('button', { name: 'Gebühr verrechnen' })
}

describe('TyreSetFeeAction (AUT-4694)', () => {
  afterEach(cleanup)

  it('offers billing only while the API reports the fee as open', () => {
    expect(renderAction({ ...stored, storageFeeOpen: true })).toBeEnabled()
    cleanup()
    const closed = renderAction({ ...stored, storageFeeOpen: false })
    expect(closed === null || closed.hasAttribute('disabled')).toBe(true)
  })
})
