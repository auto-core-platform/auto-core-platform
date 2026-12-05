import { describe, expect, it } from 'vitest'

import { classifyTyreLabelInput, tyreSetLabelCode, tyreSetLabelUrl } from './tyre-label'

const ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'

describe('tyre label helpers', () => {
  it('derives the 8-character code and the own-origin label URL', () => {
    expect(tyreSetLabelCode(ID)).toBe('3F2A9C1E')
    expect(tyreSetLabelUrl('https://app.example', ID)).toBe(`https://app.example/workshop/tyre-storage/${ID}`)
  })

  it.each([
    ['3F2A9C1E', 'code'],
    [` ${ID} `, 'url-or-id'],
    [`https://app.example/workshop/tyre-storage/${ID}`, 'url-or-id'],
    ['W-1130QA', null],
    [`https://app.example/customers/${ID}`, null],
    [`see ${ID}`, null],
    ['Muster', null],
    ['', null],
  ] as const)('classifies %s as %s', (text, kind) => {
    expect(classifyTyreLabelInput(text)).toBe(kind)
  })
})
