import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { StorageLocation } from '@/api/locations'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LocationRowActions } from './location-row-actions'

registerGermanUiForTests()

const row = (type: StorageLocation['type']) => ({ id: 'loc-1', code: 'R1-1', name: 'Fach 1', type }) as StorageLocation
const PRINT = 'Etikett für Fach 1 (R1-1) drucken'

describe('LocationRowActions (AUT-3144)', () => {
  it('offers the label of a storage bin, also without any manage action', () => {
    const onPrintLabel = vi.fn()
    render(<LocationRowActions location={row('bin')} onPrintLabel={onPrintLabel} />)
    fireEvent.click(screen.getByRole('button', { name: PRINT }))
    expect(onPrintLabel).toHaveBeenCalledExactlyOnceWith(row('bin'))
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it.each(['warehouse', 'shelf'] as const)('offers no label for a %s, but keeps its other actions', (type) => {
    render(
      <LocationRowActions location={row(type)} onPrintLabel={vi.fn()}>
        <button type="button">manage</button>
      </LocationRowActions>,
    )
    expect(screen.queryByRole('button', { name: PRINT })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'manage' })).toBeInTheDocument()
  })

  it('offers no label for an inactive bin, which the bin picker would not find', () => {
    render(<LocationRowActions location={{ ...row('bin'), is_active: false }} onPrintLabel={vi.fn()} />)
    expect(screen.queryByRole('button', { name: PRINT })).not.toBeInTheDocument()
  })
})
