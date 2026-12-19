import { describe, expect, it } from 'vitest'
import type { WorkshopTask } from '@/api/types'
import { buildAdoptPayload, findingLinesAdopted, missingFindingLines, findingLinesTotalNet, parseFindingLines } from './mechanic-finding-lines'

const RAW = [
  { type: 'PART', item_no: 'RL-1', description: 'Radlager', quantity: 1, unit_price_cents: 8900 },
  { type: 'LABOR', item_no: 'AW', description: 'Einbau', quantity: 1.5, unit_price_cents: 12800 },
]

const task = (lineItems: WorkshopTask['lineItems']) => ({ id: 't1', lineItemsVersion: 4, lineItems }) as WorkshopTask

describe('mechanic finding lines', () => {
  it('parses the lines and sums 89,00 + 1,5 x 128,00 to 281,00 net', () => {
    const lines = parseFindingLines(RAW)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ qty: 1, unitPrice: 89 })
    expect(findingLinesTotalNet(lines)).toBe(281)
  })

  it('returns no lines for missing or malformed data', () => {
    expect(parseFindingLines(undefined)).toEqual([])
    expect(parseFindingLines([{ type: 'PART' }, 'x'])).toEqual([])
  })

  it('appends the lines to the existing ones and keeps the saved ids', () => {
    const existing = [{ id: 'l1', type: 'PART', itemNo: 'A', description: 'Öl', qty: 4, unitPrice: 9 }] as WorkshopTask['lineItems']
    const payload = buildAdoptPayload(task(existing), parseFindingLines(RAW))
    expect(payload).toHaveLength(3)
    expect(payload[0].id).toBe('l1')
    expect(payload[1]).toMatchObject({ itemNo: 'RL-1', qty: 1, unitPrice: 89 })
    expect(payload[1].id).toBeUndefined()
  })

  it('knows when every line is already on the task', () => {
    const lines = parseFindingLines(RAW)
    const on = [
      { id: 'a', itemNo: 'RL-1', description: 'Radlager' },
      { id: 'b', itemNo: 'AW', description: 'Einbau' },
    ] as WorkshopTask['lineItems']
    expect(findingLinesAdopted(task(on), lines)).toBe(true)
    expect(findingLinesAdopted(task([]), lines)).toBe(false)
    expect(findingLinesAdopted(undefined, lines)).toBe(false)
  })

  it('adds only the lines the task does not have yet', () => {
    const lines = parseFindingLines(RAW)
    const on = [{ id: 'a', itemNo: 'RL-1', description: 'Radlager' }] as WorkshopTask['lineItems']
    expect(missingFindingLines(task(on), lines).map((line) => line.itemNo)).toEqual(['AW'])
  })
})
