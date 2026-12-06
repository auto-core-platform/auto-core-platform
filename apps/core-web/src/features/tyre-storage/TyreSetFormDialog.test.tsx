import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSetFormDialog } from './TyreSetFormDialog'

registerGermanUiForTests()

vi.mock('@/api/tyre-storage', () => ({
  useUpdateTyreSet: () => ({ mutateAsync: vi.fn() }),
}))

describe('TyreSetFormDialog', () => {
  it('edits label, season, bin and dimension without a storage location', () => {
    render(
      <TyreSetFormDialog
        open
        onOpenChange={() => {}}
        existing={{
          id: 'set-1',
          number: 'TS-000042',
          customerId: 'cust-1',
          siteId: 'site-1',
          label: 'Winter',
          season: 'WINTER',
          tyreCount: 4,
          rimType: 'NONE',
          status: 'IN_STORAGE',
          dotCodes: [],
        }}
      />,
    )

    expect(screen.queryByText('Lagerort')).not.toBeInTheDocument()
    expect(screen.getByText(deInventory.tyreStorage.form.editTitle)).toBeInTheDocument()
  })
})
