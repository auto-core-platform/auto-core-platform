import { fireEvent, render, screen, within } from '@testing-library/react'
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
  it('WHEN opened THEN bins show as Code — Name under their warehouse', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))

    expect(screen.getByText('WH-TIRE-01 — Reifenhotel')).toBeInTheDocument()
    expect(screen.getByText('WH-VIE-01 — Teilelager')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'WH-TIRE-01-GEN — General Bin' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'WH-VIE-01-A01 — Regal A, Fach 01' })).toBeInTheDocument()
  })

  it('WHEN a code is typed THEN only matching bins remain and picking shows Code — Name', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))
    fireEvent.change(screen.getByPlaceholderText('Code oder Name suchen…'), { target: { value: 'a02' } })

    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    fireEvent.click(within(options[0]).getByText('WH-VIE-01-A02 — Regal A, Fach 02'))
    expect(screen.getByRole('combobox', { name: 'Lagerplatz' })).toHaveTextContent('WH-VIE-01-A02 — Regal A, Fach 02')
  })

  it('EMPTY: WHEN nothing matches THEN it says so', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))
    fireEvent.change(screen.getByPlaceholderText('Code oder Name suchen…'), { target: { value: 'nope' } })

    expect(screen.getByText('Kein Lagerplatz gefunden')).toBeInTheDocument()
  })

  it('hides the excluded bin', () => {
    render(<Harness excludeId="b-1" />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Lagerplatz' }))

    expect(screen.queryByRole('option', { name: /A01/ })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: /A02/ })).toBeInTheDocument()
  })
})
