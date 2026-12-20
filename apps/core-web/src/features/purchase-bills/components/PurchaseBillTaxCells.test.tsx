import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PurchaseBillTaxCells } from './PurchaseBillTaxCells'
import type { BillLine } from '../types'

registerGermanUiForTests()

const line: BillLine = {
  tempId: 'l-1',
  source: 'manual',
  description: 'Teil',
  quantity: 1,
  unitCost: 100,
  taxRate: 0,
  taxCode: 'INTRA_COMMUNITY',
}

function renderCells(next: Partial<BillLine>, allowedRates: readonly number[] = [20, 13, 10, 0]) {
  render(
    <table>
      <tbody>
        <tr aria-label="Zeile">
          <PurchaseBillTaxCells line={{ ...line, ...next }} allowedRates={allowedRates} onChange={vi.fn()} />
        </tr>
      </tbody>
    </table>,
  )
  return within(screen.getAllByRole('combobox')[0]).getAllByRole('option').map((option) => option.textContent)
}

describe('PurchaseBillTaxCells (AUT-2570)', () => {
  it.each(['INTRA_COMMUNITY', 'REVERSE_CHARGE', 'THIRD_COUNTRY'] as const)(
    'offers only 0 %% for %s',
    (taxCode) => {
      expect(renderCells({ taxCode })).toEqual(['0 %'])
    },
  )

  it('offers 0, 10, 13 and 20 % for a domestic line', () => {
    expect(renderCells({ taxCode: 'DOMESTIC', taxRate: 20 })).toEqual(['20 %', '13 %', '10 %', '0 %'])
  })

  it('offers 19, 7 and 0 % for a domestic line of a German entity (AUT-2883)', () => {
    expect(renderCells({ taxCode: 'DOMESTIC', taxRate: 19 }, [19, 7, 0])).toEqual(['19 %', '7 %', '0 %'])
  })
})
