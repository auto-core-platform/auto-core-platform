import { expect, it } from 'vitest'
import { countTaskParts, taskPartsState } from './task-part-count'

it('counts the parts that are not on the bench yet, without labor and cancelled lines', () => {
  const part = (partExecutionStatus: string | null) => ({ type: 'PART', partExecutionStatus })
  expect(
    countTaskParts([part('REQUESTED'), part('PENDING_PICK'), part('STAGED'), part('CONSUMED'), part(null), part('CANCELLED'), { type: 'LABOR' }]),
  ).toEqual({ total: 5, open: 2 })
  expect(countTaskParts([])).toEqual({ total: 0, open: 0 })
})

const lines = (...states: Array<string | null>) => states.map((partExecutionStatus, index) => ({ id: `l${index}`, type: 'PART', partExecutionStatus }))

it.each([
  ['one part has no order', 'IN_PROGRESS', ['REQUESTED', 'PENDING_PICK', 'CONSUMED'], ['l0'], { total: 3, open: 2, state: 'open' }],
  ['every open part is ordered', 'IN_PROGRESS', ['REQUESTED', 'STAGED'], ['l0'], { total: 2, open: 1, state: 'ordered' }],
  ['all parts are on the bench', 'IN_PROGRESS', ['STAGED', 'CONSUMED'], [], { total: 2, open: 0, state: 'ready' }],
  ['all parts are fitted', 'IN_PROGRESS', ['CONSUMED', 'CONSUMED'], [], { total: 2, open: 0, state: 'used' }],
  ['parts without a stock step in an open task', 'IN_PROGRESS', [null, null], [], { total: 2, open: 0, state: 'untracked' }],
  ['parts without a stock step in a done task', 'DONE', [null, null], [], { total: 2, open: 0, state: 'used' }],
] as const)('says one word for the parts of a task: %s', (_name, status, parts, ordered, expected) => {
  expect(taskPartsState({ status, lineItems: lines(...parts) }, (id) => (ordered as readonly string[]).includes(id))).toEqual(expected)
})
