// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

import { isEditableElement } from './shortcut-guard'

describe('isEditableElement (AUT-2305)', () => {
  it.each([
    ['bank invoice checkbox', '<input type="checkbox" data-suggestion-check="0" />', false],
    ['plain checkbox', '<input type="checkbox" />', true],
    ['text input carrying the bank marker', '<input type="text" data-suggestion-check="0" />', true],
  ])('%s -> %s', (_label, html, expected) => {
    document.body.innerHTML = html
    expect(isEditableElement(document.querySelector('input'))).toBe(expected)
  })
})
