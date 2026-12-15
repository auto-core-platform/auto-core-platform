import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RevenueGroupTable } from './RevenueGroupTable'
import type { RevenueGroup } from '@/api/types'
import deSettings from '../../../../locales/de/settings.json'

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }))
vi.mock('@/components/RevenueGroupRowActions', () => ({ RevenueGroupRowActions: () => null }))

const group = (id: number, tax_rate: number): RevenueGroup => ({
  id,
  name: `G${id}`,
  tax_rate,
  account_number: '4000',
  is_default: false,
  is_active: true,
  catalog_item_count: 0,
  margin_rule_count: 0,
})

afterEach(cleanup)

describe('RevenueGroupTable tax rate', () => {
  it('formats rates de-AT with a space before the percent sign', () => {
    render(<RevenueGroupTable groups={[group(1, 20.5), group(2, 20), group(3, 0), group(4, 13)]} />)
    const cells = screen.getAllByRole('row').map((row) => row.querySelectorAll('td')[1]?.textContent)
    expect(cells.slice(1)).toEqual(['20,5 %', '20 %', '0 %', '13 %'])
  })

  it.each([
    [205, '205 %'],
    [12.001, '12,001 %'],
    [-5, '-5 %'],
  ])('keeps the invalid-rate marker and the stored value for %s', (rate, text) => {
    render(<RevenueGroupTable groups={[group(1, rate)]} />)
    const cell = screen.getAllByRole('row')[1].querySelectorAll('td')[1]
    expect(cell.textContent).toBe(`${text} ${deSettings.revenueGroups.table.invalidRate}`)
  })
})
