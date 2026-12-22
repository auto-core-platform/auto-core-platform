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

  it('offers 19 % (default) or 7 % export tax rate for DE IG and RC lines while keeping 0 % payable rate (AUT-2885)', () => {
    for (const taxCode of ['INTRA_COMMUNITY', 'REVERSE_CHARGE'] as const) {
      const { unmount } = render(
        <table>
          <tbody>
            <tr aria-label="Zeile">
              <PurchaseBillTaxCells
                line={{ ...line, taxCode, exportTaxRate: 19 }}
                allowedRates={[19, 7, 0]}
                onChange={vi.fn()}
              />
            </tr>
          </tbody>
        </table>,
      )
      const combos = screen.getAllByRole('combobox')
      expect(combos).toHaveLength(3)
      expect(within(combos[0]).getAllByRole('option').map((o) => o.textContent)).toEqual(['0 %'])
      expect(within(combos[2]).getAllByRole('option').map((o) => o.textContent)).toEqual(['19 %', '7 %'])
      expect(combos[2]).toHaveValue('19')
      unmount()
    }
  })

  it('shows an old draft without a stored rate as not chosen, not as 19 %% (AUT-2885)', () => {
    renderCells({ taxCode: 'INTRA_COMMUNITY' }, [19, 7, 0])
    const select = screen.getAllByRole('combobox')[2]
    expect(select).toHaveValue('')
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['nicht gewählt (19 %)', '19 %', '7 %'])
  })

  it('does not show export tax rate selector for AT entities or THIRD_COUNTRY lines (AUT-2885)', () => {
    render(
      <table>
        <tbody>
          <tr aria-label="Zeile">
            <PurchaseBillTaxCells
              line={{ ...line, taxCode: 'INTRA_COMMUNITY' }}
              allowedRates={[20, 13, 10, 0]}
              onChange={vi.fn()}
            />
          </tr>
        </tbody>
      </table>,
    )
    expect(screen.getAllByRole('combobox')).toHaveLength(2)
  })
})
