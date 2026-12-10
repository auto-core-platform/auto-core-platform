// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isWorkshopEstimateOrderOpen } from './workshop-estimate-permissions'

const ALL_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED', 'INVOICED']

/** AUT-1919: the web list must stay the same as the backend's WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES. */
describe('estimate order statuses', () => {
  it('match the backend list of open statuses', () => {
    const source = readFileSync(
      resolve(__dirname, '../../../../core-api/src/workshop/workshop-estimate.constants.ts'),
      'utf8',
    )
    const block = /WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES[^=]*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? ''
    const backendOpen = [...block.matchAll(/WorkshopOrderStatus\.(\w+)/g)].map((m) => m[1]).sort()
    const webOpen = ALL_STATUSES.filter((status) => isWorkshopEstimateOrderOpen(status)).sort()

    expect(backendOpen.length).toBeGreaterThan(0)
    expect(webOpen).toEqual(backendOpen)
  })
})
