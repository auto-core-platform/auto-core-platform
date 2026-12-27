import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import type { StorageLocation } from '@/api/locations'
import { BinPicker } from './BinPicker'
import { filterBinGroups, groupBinsByWarehouse } from './bin-groups'

const loc = (id: string, code: string, name: string, type: StorageLocation['type'], parent_id: string | null = null) =>
  ({ id, code, name, type, parent_id }) as StorageLocation

const locations = [
  loc('wh-tire', 'WH-TIRE-01', 'Reifenhotel', 'warehouse'),
  loc('wh-parts', 'WH-VIE-01', 'Teilelager', 'warehouse'),
  loc('shelf', 'WH-VIE-01-A', 'Regal A', 'shelf', 'wh-parts'),
  loc('b-gen', 'WH-TIRE-01-GEN', 'General Bin', 'bin', 'wh-tire'),
  loc('b-1', 'WH-VIE-01-A01', 'Regal A, Fach 01', 'bin', 'shelf'),
  loc('b-2', 'WH-VIE-01-A02', 'Regal A, Fach 02', 'bin', 'shelf'),
]

function Harness({ excludeId }: { excludeId?: string }) {
  const [value, setValue] = useState('')
  return (
    <BinPicker
      ariaLabel="Lagerplatz"
      placeholder="Lagerplatz wählen"
      value={value}
      onChange={setValue}
      locations={locations}
      excludeId={excludeId}
    />
  )
}

describe('groupBinsByWarehouse', () => {
  it('groups bins by warehouse across the parent chain and sorts by code', () => {
    const groups = groupBinsByWarehouse(locations, 'Ohne Lager')
    expect(groups.map((g) => [g.label, g.bins.map((b) => b.code)])).toEqual([
      ['WH-TIRE-01 — Reifenhotel', ['WH-TIRE-01-GEN']],
      ['WH-VIE-01 — Teilelager', ['WH-VIE-01-A01', 'WH-VIE-01-A02']],
    ])
  })

  it('puts bins without a warehouse into the fallback group', () => {
    const groups = groupBinsByWarehouse([loc('x', 'X1', 'Lose', 'bin')], 'Ohne Lager')
    expect(groups.map((g) => g.label)).toEqual(['Ohne Lager'])
  })

  it('EMPTY: filter drops groups without a match', () => {
    const groups = groupBinsByWarehouse(locations, 'Ohne Lager')
    expect(filterBinGroups(groups, 'zzz')).toEqual([])
    expect(filterBinGroups(groups, 'gen').map((g) => g.key)).toEqual(['wh-tire'])
  })
})

describe('BinPicker', () => {
  it('hides the excluded bin', () => {
    render(<Harness excludeId="b-1" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))

    expect(screen.queryByRole('option', { name: /A01/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /A02/ })).toBeInTheDocument()
  })

  it('AUT-3144: a scanned bin code with Enter selects that bin, not the first partial match', () => {
    const scanLocations = [loc('long', 'R1-10', 'Fach R1-1 alt', 'bin'), loc('exact', 'R1-1', 'Fach', 'bin')]
    function ScanHarness() {
      const [value, setValue] = useState('')
      return <BinPicker ariaLabel="Lagerplatz" placeholder="wählen" value={value} onChange={setValue} locations={scanLocations} />
    }
    render(<ScanHarness />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))
    const input = screen.getAllByRole('combobox').find((element) => element.tagName === 'INPUT')!
    fireEvent.change(input, { target: { value: 'r1-1' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Lagerplatz' })).toHaveTextContent('R1-1')
    expect(screen.getByRole('combobox', { name: 'Lagerplatz' })).not.toHaveTextContent('R1-10')
  })
})
